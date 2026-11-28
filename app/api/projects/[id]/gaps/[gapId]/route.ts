
import { z } from 'zod';
import {
  body,
  gapOr404,
  HttpError,
  idempotency,
  ok,
  route,
  type Ctx,
} from '@/lib/server/api';
import { ownedProject, projectFor } from '@/lib/server/projects';
import {
  addEvidence,
  createGap,
  getGap,
  listEvidence,
  listValidations,
  listVersions,
  mergeGaps,
  recomputeGrade,
  updateGap,
} from '@/lib/server/gaps';
import { listSearches } from '@/lib/server/papers';
import { enqueueJob, listJobs } from '@/lib/server/jobs';
import { db } from '@/lib/server/db';
import { llmAvailable } from '@/lib/server/llm';
import { planOf } from '@/lib/plans';
import {
  GAP_TYPES_ALL,
  CONDITIONS_ALL,
  STATUS_LABELS,
  type GapType,
  type EvidenceCondition,
  type GapStatus,
} from '@/lib/research/taxonomy';

type P = Ctx<{ id: string; gapId: string }>;

export const GET = route(async (request: Request, ctx: P) => {
  const { id, gapId } = await ctx.params;
  const { project, user } = await projectFor(request, id);
  const gap = await gapOr404(project.id, gapId);
  const jobs = (await listJobs(project.id, 30))
    .filter((j) => j.params.gapId === gap.id)
    .slice(0, 5)
    .map((j) => ({
      id: j.id,
      kind: j.kind,
      status: j.status,
      message: j.message,
      created_at: j.created_at,
    }));
  type Child = { id: string; code: string; title: string; status: string };
  const childRows = [
    ...(await db.find<Child>('gaps', { parent_id: gap.id }, { select: ['code', 'title', 'status'] })),
    ...(await db.find<Child>('gaps', { merged_into: gap.id }, { select: ['code', 'title', 'status'] })),
  ];
  const children = [...new Map(childRows.map((c) => [c.id, { id: c.id, code: c.code, title: c.title, status: c.status }])).values()];
  return ok({
    gap,
    project: { id: project.id, title: project.title, topic: project.topic },
    evidence: await listEvidence(gap.id),
    validations: await listValidations(gap.id),
    versions: (await listVersions(gap.id)).map(({ snapshot, ...v }) => ({
      ...v,
      status: snapshot?.status,
      title: snapshot?.title,
    })),
    searches: await listSearches(project.id, gap.id),
    // Monitoring is part of the hosted edition.
    monitor: null,
    events: [],
    jobs,
    related: children,
    parent: gap.parent_id ? await getGap(gap.parent_id) : null,
    mergedInto: gap.merged_into ? await getGap(gap.merged_into) : null,
    access: user && project.owner_id === user.id ? 'owner' : 'anonymous',
    ai: llmAvailable(),
  });
});

const Patch = z.object({
  title: z.string().trim().min(5).max(200).optional(),
  statement: z.string().trim().min(10).max(2000).optional(),
  scope: z.string().trim().max(600).nullable().optional(),
  unresolved: z.string().trim().max(1000).nullable().optional(),
  known: z.string().trim().max(1000).nullable().optional(),
  why_matters: z.string().trim().max(1000).nullable().optional(),
  types: z
    .array(z.enum(GAP_TYPES_ALL as [GapType, ...GapType[]]))
    .min(1)
    .max(5)
    .optional(),
  conditions: z
    .array(
      z.enum(CONDITIONS_ALL as [EvidenceCondition, ...EvidenceCondition[]]),
    )
    .max(5)
    .optional(),
  notes: z.string().max(5000).nullable().optional(),
  ongoing: z.boolean().optional(),
  reason: z.string().trim().max(300).optional(),
});

/** Refine: your edits are versioned as user changes; a refined gap goes back to candidate until challenged again. */
export const PATCH = route(async (request: Request, ctx: P) => {
  const { id, gapId } = await ctx.params;
  const { project } = await ownedProject(request, id);
  const gap = await gapOr404(project.id, gapId);
  const { reason, ...input } = await body(request, Patch);
  const substantive = ['title', 'statement', 'scope', 'unresolved'].some(
    (k) => (input as Record<string, unknown>)[k] !== undefined,
  );
  const changed = Object.keys(input).filter(
    (k) => (input as Record<string, unknown>)[k] !== undefined,
  );
  const updated = await updateGap(
    gap.id,
    {
      ...input,
      ...(substantive && !['rejected'].includes(gap.status)
        ? {
            status: 'candidate' as GapStatus,
            status_reason: 'Refined by you; challenge it again to re-check.',
          }
        : {}),
    },
    'user',
    `${reason ? `${reason}: ` : ''}edited ${changed.join(', ')}`,
  );
  return ok({ gap: updated });
});

const Action = z.discriminatedUnion('action', [
  // Deeper challenges, development, narrowing, sensitivity runs and monitoring are hosted-edition features.
  z.object({
    action: z.literal('challenge'),
    depth: z.literal('quick').optional(),
  }),
  z.object({ action: z.literal('save') }),
  z.object({ action: z.literal('unsave') }),
  z.object({
    action: z.literal('reject'),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({
    action: z.literal('close'),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({ action: z.literal('restore') }),
  z.object({
    action: z.literal('merge'),
    sourceIds: z.array(z.string().max(80)).min(1).max(10),
  }),
  z.object({
    action: z.literal('split'),
    parts: z
      .array(
        z.object({
          title: z.string().trim().min(5).max(200),
          statement: z.string().trim().min(10).max(2000),
        }),
      )
      .min(2)
      .max(4),
  }),
]);

export const POST = route(async (request: Request, ctx: P) => {
  const { id, gapId } = await ctx.params;
  const { project, user } = await ownedProject(request, id);
  const gap = await gapOr404(project.id, gapId);
  const input = await body(request, Action);
  const plan = planOf(user.plan);
  switch (input.action) {
    case 'challenge': {
      const job = await enqueueJob({
        projectId: project.id,
        ownerId: user.id,
        kind: 'challenge',
        depth: 'quick',
        params: { gapId: gap.id },
        idempotencyKey: idempotency(request, `challenge:${gap.id}`),
        plan: user.plan,
      });
      return ok({ job }, { status: 202 });
    }
    case 'save': {
      let saved = 0;
      for (const p of await db.find<{ id: string }>('projects', { owner_id: user.id }, { select: ['id'] }))
        saved += await db.count('gaps', { project_id: p.id, saved: 1 });
      if (plan.savedGaps !== null && saved >= plan.savedGaps)
        throw new HttpError(
          402,
          `The ${plan.name} plan saves up to ${plan.savedGaps} gaps.`,
          'quota',
        );
      return ok({ gap: await updateGap(gap.id, { saved: true }, 'user', 'Saved') });
    }
    case 'unsave':
      return ok({
        gap: await updateGap(
          gap.id,
          { saved: false },
          'user',
          'Removed from saved gaps',
        ),
      });
    case 'reject':
      return ok({
        gap: await updateGap(
          gap.id,
          { status: 'rejected', status_reason: input.reason },
          'user',
          `Rejected: ${input.reason}`,
        ),
      });
    case 'close':
      return ok({
        gap: await updateGap(
          gap.id,
          { status: 'addressed', status_reason: input.reason },
          'user',
          `Closed as addressed: ${input.reason}`,
        ),
      });
    case 'restore': {
      const previous = (await listVersions(gap.id)).find(
        (v) =>
          v.snapshot && !['rejected', 'addressed'].includes(v.snapshot.status),
      );
      const status = (previous?.snapshot.status ?? 'candidate') as GapStatus;
      return ok({
        gap: await updateGap(
          gap.id,
          {
            status,
            status_reason: `Restored by you (was ${STATUS_LABELS[gap.status]})`,
            merged_into: null,
          },
          'user',
          'Restored',
        ),
      });
    }
    case 'merge': {
      for (const sid of input.sourceIds) await gapOr404(project.id, sid);
      return ok({ gap: await mergeGaps(gap.id, input.sourceIds) });
    }
    case 'split': {
      const parts = [];
      for (const part of input.parts) {
        {
          const child = await createGap(
            project.id,
            {
              ...part,
              origin: gap.origin,
              types: gap.types,
              conditions: gap.conditions,
              unresolved: part.statement,
              basis: part.statement,
              boundaries: gap.boundaries,
              parent_id: gap.id,
            },
            'user',
            `Split from ${gap.code}`,
          );
          for (const e of (await listEvidence(gap.id)).filter(
            (x) => x.relation === 'supporting',
          ))
            await addEvidence(child.id, { ...e, note: `Inherited from ${gap.code}` });
          await recomputeGrade(child.id);
          parts.push(child);
        }
      }
      await updateGap(
        gap.id,
        {
          status: 'rejected',
          status_reason: `Split into ${parts.map((p) => p.code).join(', ')}`,
        },
        'user',
        `Split into ${parts.map((p) => p.code).join(', ')}`,
      );
      return ok({ parts }, { status: 201 });
    }
  }
});
