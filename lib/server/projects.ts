/** Projects: creation, ownership checks (signed-in owner or anonymous claim token), scope and claiming. */
import 'server-only';
import type { Depth } from '@/lib/plans';
import { planOf } from '@/lib/plans';
import type { SourceGroup } from '@/lib/research/sources/types';
import { db, json, newId, now } from './db';
import { HttpError } from './http';
import { anonToken, sha256, userFromRequest, type User } from './auth';
import { claimUsage } from './usage';

export const TASK_MODES = {
  discover: {
    label: 'Research gap discovery',
    detail: 'Find unresolved questions in a topic.',
  },
  validate: {
    label: 'Validate a gap',
    detail: 'Check whether a gap you have in mind is still open.',
  },
  novelty: {
    label: 'Novelty check',
    detail: 'Find studies similar to a study you propose.',
  },
  contradiction: {
    label: 'Contradiction finder',
    detail: 'Look for comparable studies with conflicting findings.',
  },
  methodology: {
    label: 'Methodology gap finder',
    detail: 'Look for methods, designs and measures the literature lacks.',
  },
  topic: {
    label: 'Feasible topic finder',
    detail: 'Find gaps that suit your level, time and data access.',
  },
  paper: {
    label: 'Analyze a paper',
    detail: 'Investigate a paper and the research surrounding it.',
  },
  collection: {
    label: 'Analyze a collection',
    detail: 'Extract and compare your uploaded papers or bibliography.',
  },
  bridge: {
    label: 'Interdisciplinary bridge',
    detail: 'Investigate connections between two fields or concepts.',
  },
  emerging: {
    label: 'Emerging research',
    detail:
      'Compare recent work and early evidence with the established literature.',
  },
} as const;
export type TaskMode = keyof typeof TASK_MODES;

export type Scope = {
  facets: string[];
  synonyms: string[];
  queries: string[];
  inclusion: string[];
  exclusion: string[];
  groups: SourceGroup[];
  fromYear?: number | null;
  toYear?: number | null;
  population?: string;
  region?: string;
  methodology?: string;
  constraints?: {
    time?: string;
    budget?: string;
    dataAccess?: string;
    skills?: string;
    ethics?: string;
  };
  plannedBy?: 'ai' | 'rules' | 'user';
  plannedAt?: string;
};

export type Project = {
  id: string;
  owner_id: string | null;
  title: string;
  mode: TaskMode;
  topic: string;
  objective: string | null;
  statement: string | null;
  discipline: string | null;
  level: string | null;
  depth: Depth;
  scope: Scope;
  status: string;
  archived: number;
  created_at: string;
  updated_at: string;
};

type ProjectRow = Omit<Project, 'scope'> & {
  scope_json: string;
  anon_token_hash: string | null;
};

export const emptyScope = (): Scope => ({
  facets: [],
  synonyms: [],
  queries: [],
  inclusion: [],
  exclusion: [],
  groups: ['papers'],
});

const toProject = (row: ProjectRow): Project => {
  const { scope_json, anon_token_hash: _anon, ...rest } = row;
  return {
    ...rest,
    scope: { ...emptyScope(), ...json<Partial<Scope>>(scope_json, {}) },
  };
};

export async function createProject(input: {
  owner: User | null;
  anonToken?: string | null;
  ipHash?: string | null;
  mode: TaskMode;
  topic: string;
  title?: string;
  objective?: string | null;
  statement?: string | null;
  discipline?: string | null;
  level?: string | null;
  depth: Depth;
  scope?: Partial<Scope>;
}): Promise<Project> {
  if (input.owner) {
    const plan = planOf(input.owner.plan);
    const active = await db.count('projects', {
      owner_id: input.owner.id,
      archived: 0,
    });
    if (plan.activeProjects !== null && active >= plan.activeProjects) {
      throw new HttpError(
        402,
        `The ${plan.name} plan allows ${plan.activeProjects} active project${plan.activeProjects === 1 ? '' : 's'}. Archive a project to start another.`,
        'quota',
      );
    }
  }
  const id = newId();
  const scope = { ...emptyScope(), ...input.scope };
  await db.set('projects', id, {
    owner_id: input.owner?.id ?? null,
    anon_token_hash: input.owner
      ? null
      : input.anonToken
        ? sha256(input.anonToken)
        : null,
    ip_hash: input.ipHash ?? null,
    title: (input.title?.trim() || input.topic.trim()).slice(0, 200),
    mode: input.mode,
    topic: input.topic.trim(),
    objective: input.objective ?? null,
    statement: input.statement ?? null,
    discipline: input.discipline ?? null,
    level: input.level ?? null,
    depth: input.depth,
    scope_json: JSON.stringify(scope),
    status: 'draft',
    archived: 0,
    created_at: now(),
    updated_at: now(),
  });
  return (await getProjectRaw(id))!;
}

export async function getProjectRaw(id: string): Promise<Project | null> {
  const row = await db.get<ProjectRow>('projects', id);
  return row ? toProject(row) : null;
}

/** The project when the requester owns it (account) or holds its anonymous token; 404 otherwise. */
export async function projectFor(
  request: Request,
  id: string,
): Promise<{ project: Project; user: User | null }> {
  const user = await userFromRequest(request);
  const row = await db.get<ProjectRow>('projects', id);
  if (row) {
    if (row.owner_id && user && row.owner_id === user.id)
      return { project: toProject(row), user };
    const anon = anonToken(request);
    if (!row.owner_id && anon && row.anon_token_hash === sha256(anon))
      return { project: toProject(row), user };
  }
  throw new HttpError(404, 'Project not found.');
}

/** Write access requires an account (anonymous runs are read-only until claimed). */
export async function ownedProject(
  request: Request,
  id: string,
): Promise<{ project: Project; user: User }> {
  const { project, user } = await projectFor(request, id);
  if (!user || project.owner_id !== user.id)
    throw new HttpError(
      401,
      'Sign in to save and change this project.',
      'auth',
    );
  return { project, user };
}

export async function listProjects(userId: string, archived = false) {
  const rows = await db.find<ProjectRow>(
    'projects',
    { owner_id: userId, archived: archived ? 1 : 0 },
    { orderBy: [['updated_at', 'desc']] },
  );
  return Promise.all(
    rows
      .map(toProject)
      .map(async (project) => ({ ...project, ...(await projectCounts(project.id)) })),
  );
}

const OPEN_GAP = ['candidate', 'provisional', 'supported', 'partially_addressed'];
export async function projectCounts(projectId: string) {
  const [papers, gaps, jobs] = await Promise.all([
    db.find<{ screening: string; fulltext_status: string }>(
      'papers',
      { project_id: projectId },
      { select: ['screening', 'fulltext_status'] },
    ),
    db.find<{ status: string; saved: number }>(
      'gaps',
      { project_id: projectId, merged_into: null },
      { select: ['status', 'saved'] },
    ),
    db.find<{
      id: string;
      status: string;
      stage: string | null;
      progress: number;
      message: string | null;
    }>(
      'jobs',
      { project_id: projectId },
      {
        select: ['status', 'stage', 'progress', 'message', 'created_at'],
        orderBy: [['created_at', 'desc']],
        limit: 1,
      },
    ),
  ]);
  const job = jobs[0];
  return {
    counts: {
      papers: papers.length,
      included: papers.filter((p) => p.screening === 'included').length,
      fulltext: papers.filter((p) => p.fulltext_status === 'read').length,
      gaps: gaps.length,
      openGaps: gaps.filter((g) => OPEN_GAP.includes(g.status)).length,
      supportedGaps: gaps.filter((g) => g.status === 'supported').length,
      closedGaps: gaps.filter((g) => ['addressed', 'rejected'].includes(g.status)).length,
      savedGaps: gaps.reduce((n, g) => n + Number(g.saved ?? 0), 0),
    },
    lastJob: job
      ? {
          id: job.id,
          status: job.status,
          stage: job.stage ?? null,
          progress: job.progress,
          message: job.message ?? null,
        }
      : null,
  };
}

export async function updateProject(
  id: string,
  patch: Partial<
    Pick<
      Project,
      | 'title'
      | 'objective'
      | 'statement'
      | 'discipline'
      | 'level'
      | 'depth'
      | 'status'
      | 'archived'
    >
  > & { scope?: Scope },
) {
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === 'scope') fields.scope_json = JSON.stringify(value);
    else fields[key] = value;
  }
  if (!Object.keys(fields).length) return;
  fields.updated_at = now();
  await db.update('projects', id, fields);
}

/** Attach anonymous projects held by this browser to the account (sign-in preserves results). */
export async function claimAnonymousProjects(
  anon: string | null,
  user: User,
): Promise<string[]> {
  if (!anon) return [];
  const rows = await db.find<{ id: string }>(
    'projects',
    { anon_token_hash: sha256(anon), owner_id: null },
    { select: ['id'] },
  );
  for (const { id } of rows) {
    await db.update('projects', id, {
      owner_id: user.id,
      anon_token_hash: null,
      updated_at: now(),
    });
    await db.updateWhere('jobs', { project_id: id }, { owner_id: user.id });
    const jobs = (
      await db.find<{ id: string }>('jobs', { project_id: id }, { select: ['id'] })
    ).map((j) => j.id);
    await claimUsage(jobs, user.id);
  }
  return rows.map((r) => r.id);
}
