
import { z } from 'zod';
import { body, idempotency, ok, readProject, route, writeProject, type Ctx } from '@/lib/server/api';
import { enqueueJob, listJobs } from '@/lib/server/jobs';
import { updateProject } from '@/lib/server/projects';

export const GET = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await readProject(request, ctx);
  return ok({ jobs: await listJobs(project.id, 30) });
});

const Schema = z.object({ depth: z.literal('quick').optional() });

/** Start (or re-run) discovery. Completed stages of earlier runs are not repeated; new evidence is added. */
export const POST = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project, user } = await writeProject(request, ctx);
  const input = await body(request, Schema);
  const depth = 'quick' as const;
  if (input.depth && input.depth !== project.depth) await updateProject(project.id, { depth });
  const job = await enqueueJob({ projectId: project.id, ownerId: user.id, kind: 'discovery', depth, idempotencyKey: idempotency(request, `run:${project.id}`), plan: user.plan });
  return ok({ job }, { status: 202 });
});
