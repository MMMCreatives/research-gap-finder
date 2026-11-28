/**
 * Persistent gap entities. Every change writes an immutable snapshot to gap_versions with who made
 * it (engine or user) and why, so status history survives reopening, merging and monitoring.
 */
import 'server-only';
import type {
  EvidenceCondition,
  EvidenceGrade,
  EvidenceRelation,
  GapOrigin,
  GapStatus,
  GapType,
} from '@/lib/research/taxonomy';
import { gradeFor } from '@/lib/research/taxonomy';
import type { QuestionRating } from '@/lib/research/rank';
import { db, json, keyOf, newId, now } from './db';
import { getPaper, type Paper } from './papers';

export type Gap = {
  id: string;
  project_id: string;
  code: string;
  title: string;
  statement: string;
  scope: string | null;
  origin: GapOrigin;
  types: GapType[];
  conditions: EvidenceCondition[];
  known: string | null;
  unresolved: string | null;
  why_matters: string | null;
  blocks: string | null;
  boundaries: string | null;
  basis: string | null;
  checks: string[];
  status: GapStatus;
  status_reason: string | null;
  decided_by: 'engine' | 'user';
  grade: EvidenceGrade | null;
  ongoing: boolean;
  emerging: boolean;
  saved: boolean;
  monitored: boolean;
  notes: string | null;
  assessment: Assessment | null;
  parent_id: string | null;
  merged_into: string | null;
  version: number;
  last_validated_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Assessment = {
  generatedAt: string;
  model: string | null;
  evidence: { grade: EvidenceGrade; explanation: string };
  novelty: {
    rating: 'high' | 'moderate' | 'low' | 'unclear';
    explanation: string;
  };
  significance: {
    rating: 'high' | 'moderate' | 'low' | 'unclear';
    explanation: string;
  };
  feasibility: {
    rating: 'high' | 'moderate' | 'low' | 'unclear';
    explanation: string;
    assumptions: string[];
  };
  questions: string[];
  /** Per-question impact and feasibility; absent on assessments made before ranking existed. */
  questionRatings?: QuestionRating[];
  titles: string[];
  aims: string[];
  hypotheses: string[];
  variables: string[];
  frameworks: string[];
  designs: {
    name: string;
    description: string;
    data: string;
    resources: string;
    ethics: string;
  }[];
  contributions: string[];
  caveats: string[];
};

export type Evidence = {
  id: string;
  gap_id: string;
  paper_id: string;
  relation: EvidenceRelation;
  quote: string | null;
  section: string | null;
  basis: 'abstract' | 'full_text' | 'title' | 'metadata';
  origin: 'author_stated' | 'ai' | 'user' | 'rule';
  note: string | null;
  validation_id: string | null;
  created_at: string;
};

type GapRow = Record<string, any>;
const toGap = (row: GapRow): Gap => ({
  id: row.id,
  project_id: row.project_id,
  code: row.code,
  title: row.title,
  statement: row.statement,
  scope: row.scope,
  origin: row.origin,
  types: json(row.types_json, []),
  conditions: json(row.conditions_json, []),
  known: row.known,
  unresolved: row.unresolved,
  why_matters: row.why_matters,
  blocks: row.blocks,
  boundaries: row.boundaries,
  basis: row.basis,
  checks: json(row.checks_json, []),
  status: row.status,
  status_reason: row.status_reason,
  decided_by: row.decided_by,
  grade: row.grade,
  ongoing: Boolean(row.ongoing),
  emerging: Boolean(row.emerging),
  saved: Boolean(row.saved),
  monitored: Boolean(row.monitored),
  notes: row.notes,
  assessment: json(row.assessment_json, null),
  parent_id: row.parent_id,
  merged_into: row.merged_into,
  version: row.version,
  last_validated_at: row.last_validated_at,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

export async function getGap(id: string) {
  const row = await db.get<GapRow>('gaps', id);
  return row ? toGap(row) : null;
}
export async function gapInProject(projectId: string, gapId: string) {
  const row = await db.get<GapRow>('gaps', gapId);
  return row && row.project_id === projectId ? toGap(row) : null;
}

const codeFor = (count: number) => `GAP-${String(count + 1).padStart(3, '0')}`;

async function snapshot(gapId: string, actor: string, change: string) {
  const gap = (await getGap(gapId))!;
  await db.set('gap_versions', keyOf(gapId, gap.version), {
    gap_id: gapId,
    project_id: gap.project_id,
    version: gap.version,
    actor,
    change,
    snapshot_json: JSON.stringify({
      ...gap,
      evidence: (await listEvidence(gapId)).map(({ paper: _p, ...e }) => e),
    }),
    created_at: now(),
  });
}

export type NewGap = Pick<
  Gap,
  'title' | 'statement' | 'origin' | 'types' | 'conditions'
> &
  Partial<
    Pick<
      Gap,
      | 'scope'
      | 'known'
      | 'unresolved'
      | 'why_matters'
      | 'blocks'
      | 'boundaries'
      | 'basis'
      | 'checks'
      | 'status'
      | 'status_reason'
      | 'emerging'
      | 'parent_id'
    >
  >;

export async function createGap(
  projectId: string,
  input: NewGap,
  actor: 'engine' | 'user',
  change = 'Created',
): Promise<Gap> {
  const id = newId();
  const data = {
    project_id: projectId,
    title: input.title.slice(0, 300),
    statement: input.statement.slice(0, 2000),
    scope: input.scope ?? null,
    origin: input.origin,
    types_json: JSON.stringify(input.types),
    conditions_json: JSON.stringify(input.conditions),
    known: input.known ?? null,
    unresolved: input.unresolved ?? null,
    why_matters: input.why_matters ?? null,
    blocks: input.blocks ?? null,
    boundaries: input.boundaries ?? null,
    basis: input.basis ?? null,
    checks_json: JSON.stringify(input.checks ?? []),
    status: input.status ?? 'candidate',
    status_reason: input.status_reason ?? null,
    decided_by: actor,
    emerging: input.emerging ? 1 : 0,
    parent_id: input.parent_id ?? null,
    notes: null,
    assessment_json: null,
    last_validated_at: null,
    created_at: now(),
    updated_at: now(),
  };
  // The code comes from the project's gap count inside a transaction, so concurrent creates get distinct codes.
  await db.transaction(async (t) => {
    const existing = await t.find('gaps', { project_id: projectId }, { select: ['id'] });
    t.create('gaps', id, { ...data, code: codeFor(existing.length) });
  });
  await snapshot(id, actor, change);
  return (await getGap(id))!;
}

type GapPatch = Partial<
  Pick<
    Gap,
    | 'title'
    | 'statement'
    | 'scope'
    | 'types'
    | 'conditions'
    | 'known'
    | 'unresolved'
    | 'why_matters'
    | 'blocks'
    | 'boundaries'
    | 'status'
    | 'status_reason'
    | 'grade'
    | 'ongoing'
    | 'emerging'
    | 'saved'
    | 'monitored'
    | 'notes'
    | 'assessment'
    | 'merged_into'
    | 'last_validated_at'
    | 'checks'
  >
>;

const COLUMN: Record<string, string> = {
  types: 'types_json',
  conditions: 'conditions_json',
  assessment: 'assessment_json',
  checks: 'checks_json',
};

/** Applies a change, bumps the version and stores a snapshot. Engine changes never undo a user's status decision silently. */
export async function updateGap(
  gapId: string,
  patch: GapPatch,
  actor: 'engine' | 'user',
  change: string,
): Promise<Gap> {
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    fields[COLUMN[key] ?? key] =
      typeof value === 'boolean'
        ? value
          ? 1
          : 0
        : Array.isArray(value) || (value && typeof value === 'object')
          ? JSON.stringify(value)
          : (value as string | number | null);
  }
  if (patch.status !== undefined) fields.decided_by = actor;
  // Read-modify-write of the version keeps version numbers (and their snapshot ids) unique.
  await db.transaction(async (t) => {
    const row = await t.get<GapRow>('gaps', gapId);
    if (!row) throw new Error('gap not found');
    t.update('gaps', gapId, { ...fields, version: Number(row.version ?? 1) + 1, updated_at: now() });
  });
  await snapshot(gapId, actor, change);
  return (await getGap(gapId))!;
}

export async function addEvidence(
  gapId: string,
  input: Omit<Evidence, 'id' | 'gap_id' | 'created_at'>,
) {
  const id = keyOf(gapId, input.paper_id, input.relation);
  const gap = await db.get<{ project_id: string }>('gaps', gapId);
  await db.transaction(async (t) => {
    const existing = await t.get<Evidence>('gap_evidence', id);
    if (!existing) {
      t.create('gap_evidence', id, {
        gap_id: gapId,
        project_id: gap?.project_id ?? null,
        paper_id: input.paper_id,
        relation: input.relation,
        quote: input.quote,
        section: input.section,
        basis: input.basis,
        origin: input.origin,
        note: input.note,
        validation_id: input.validation_id,
        created_at: now(),
      });
      return;
    }
    // Same rules as the old upsert: keep existing values unless new ones are given; full text wins.
    t.update('gap_evidence', id, {
      quote: input.quote ?? existing.quote,
      section: input.section ?? existing.section,
      basis: input.basis === 'full_text' ? input.basis : existing.basis,
      note: input.note ?? existing.note,
    });
  });
}

export async function listEvidence(
  gapId: string,
): Promise<(Evidence & { paper: Paper | null })[]> {
  const rows = await db.find<Evidence>('gap_evidence', { gap_id: gapId }, { orderBy: ['relation', 'created_at'] });
  return Promise.all(rows.map(async (e) => ({ ...e, paper: await getPaper(e.paper_id) })));
}

export async function listGaps(
  projectId: string,
  filter: {
    status?: string;
    view?: string;
    type?: string;
    condition?: string;
    origin?: string;
    q?: string;
  } = {},
) {
  let rows = (await db.find<GapRow>('gaps', { project_id: projectId }, { orderBy: ['code'] })).map(toGap);
  const counts = await evidenceCounts(projectId);
  if (filter.view === 'closed')
    rows = rows.filter(
      (g) =>
        g.status === 'addressed' || g.status === 'rejected' || g.merged_into,
    );
  else if (filter.view === 'saved') rows = rows.filter((g) => g.saved);
  else if (filter.view === 'author')
    rows = rows.filter((g) => g.origin === 'author_stated' && !g.merged_into);
  else if (filter.view === 'inferred')
    rows = rows.filter((g) => g.origin === 'ai_inferred' && !g.merged_into);
  else if (filter.view !== 'all_including_closed')
    rows = rows.filter(
      (g) =>
        !g.merged_into && g.status !== 'rejected' && g.status !== 'addressed',
    );
  if (filter.status) rows = rows.filter((g) => g.status === filter.status);
  if (filter.type)
    rows = rows.filter((g) => g.types.includes(filter.type as GapType));
  if (filter.condition)
    rows = rows.filter((g) =>
      g.conditions.includes(filter.condition as EvidenceCondition),
    );
  if (filter.origin) rows = rows.filter((g) => g.origin === filter.origin);
  if (filter.q) {
    const q = filter.q.toLowerCase();
    rows = rows.filter((g) =>
      `${g.title} ${g.statement}`.toLowerCase().includes(q),
    );
  }
  return rows.map((g) => ({
    ...g,
    evidenceCounts: counts.get(g.id) ?? {
      supporting: 0,
      related: 0,
      opposing: 0,
      addressing: 0,
    },
  }));
}

/** Evidence counts per gap and relation for one project. */
async function evidenceCounts(projectId: string) {
  const map = new Map<string, Record<EvidenceRelation, number>>();
  for (const row of await db.find<{ gap_id: string; relation: EvidenceRelation }>(
    'gap_evidence',
    { project_id: projectId },
    { select: ['gap_id', 'relation'] },
  )) {
    const entry = map.get(row.gap_id) ?? {
      supporting: 0,
      related: 0,
      opposing: 0,
      addressing: 0,
    };
    entry[row.relation] = (entry[row.relation] ?? 0) + 1;
    map.set(row.gap_id, entry);
  }
  return map;
}

export async function recomputeGrade(gapId: string): Promise<EvidenceGrade> {
  const eligible = (await listEvidence(gapId)).filter(
    (e) => e.paper && !e.paper.is_retracted,
  );
  const seen = new Set<string>();
  const evidence: typeof eligible = [];
  for (const e of eligible) {
    const dataset = await db.first<{ value: string; quote: string }>('cells', [
      ['paper_id', '==', e.paper_id],
      ['column_key', '==', 'datasets'],
      ['status', '==', 'done'],
      ['origin', '!=', 'user'],
    ]);
    const identity = `${e.relation}:${dataset?.value && dataset.quote ? 'dataset:' + dataset.value.toLowerCase().replace(/\W/g, '') : e.paper!.doi?.toLowerCase() || e.paper!.title.toLowerCase().replace(/\W/g, '')}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    evidence.push(e);
  }
  const validations = await listValidations(gapId);
  const grade = gradeFor({
    supporting: evidence.filter((e) => e.relation === 'supporting').length,
    fullTextSupporting: evidence.filter(
      (e) => e.relation === 'supporting' && e.basis === 'full_text',
    ).length,
    challenged: validations.some(
      (v) =>
        ['challenge', 'sensitivity'].includes(v.kind) &&
        ['open', 'partly_addressed', 'addressed'].includes(v.verdict ?? ''),
    ),
    failedSearches: validations.reduce((sum, v) => sum + v.failed, 0),
    addressing: evidence.filter((e) => e.relation === 'addressing').length,
  });
  await db.update('gaps', gapId, { grade });
  return grade;
}

export type Validation = {
  id: string;
  gap_id: string;
  job_id: string | null;
  round: number;
  kind: string;
  queries: {
    query: string;
    provider: string;
    found: number;
    status: string;
    error?: string | null;
  }[];
  results: number;
  failed: number;
  fulltext_read: number;
  verdict: string | null;
  judged_by: string | null;
  reasoning: string | null;
  status_before: string | null;
  status_after: string | null;
  stopping_reason: string | null;
  created_at: string;
};

export async function addValidation(input: Omit<Validation, 'id' | 'created_at'>) {
  const id = newId();
  const gap = await db.get<{ project_id: string }>('gaps', input.gap_id);
  await db.set('gap_validations', id, {
    gap_id: input.gap_id,
    project_id: gap?.project_id ?? null,
    job_id: input.job_id,
    round: input.round,
    kind: input.kind,
    queries_json: JSON.stringify(input.queries),
    results: input.results,
    failed: input.failed,
    fulltext_read: input.fulltext_read,
    verdict: input.verdict,
    judged_by: input.judged_by,
    reasoning: input.reasoning,
    status_before: input.status_before,
    status_after: input.status_after,
    stopping_reason: input.stopping_reason,
    created_at: now(),
  });
  return id;
}

export async function listValidations(gapId: string): Promise<Validation[]> {
  return (await db.find<GapRow>('gap_validations', { gap_id: gapId }, { orderBy: ['created_at'] })).map(
    (row) =>
      ({
        ...row,
        queries: json(row.queries_json, []),
      }) as unknown as Validation,
  );
}

export async function listVersions(gapId: string) {
  return (
    await db.find<{
      version: number;
      actor: string;
      change: string;
      created_at: string;
      snapshot_json: string;
    }>('gap_versions', { gap_id: gapId }, { orderBy: [['version', 'desc']] })
  ).map(({ snapshot_json, version, actor, change, created_at }) => ({
    version,
    actor,
    change,
    created_at,
    snapshot: json<Gap>(snapshot_json, null as unknown as Gap),
  }));
}

/** Merge: the target keeps all evidence of the sources; sources stay visible as merged, with history. */
export async function mergeGaps(targetId: string, sourceIds: string[]): Promise<Gap> {
  const target = await getGap(targetId);
  const codes: (string | undefined)[] = [];
  for (const sourceId of sourceIds) {
    const source = await getGap(sourceId);
    codes.push(source?.code);
    if (sourceId === targetId) continue;
    for (const e of await listEvidence(sourceId)) {
      const { paper: _p, id: _id, gap_id: _g, created_at: _c, ...rest } = e;
      await addEvidence(targetId, {
        ...rest,
        note: e.note ?? `Merged from ${source?.code}`,
      });
    }
    await updateGap(
      sourceId,
      { merged_into: targetId },
      'user',
      `Merged into ${target?.code}`,
    );
  }
  await recomputeGrade(targetId);
  return updateGap(
    targetId,
    {},
    'user',
    `Merged ${codes.join(', ')} into this gap`,
  );
}
