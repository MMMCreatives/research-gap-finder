
import { z } from 'zod';
import { body, HttpError, ok, route, type Ctx } from '@/lib/server/api';
import { advanceJob, background, getJob, jobEvents, requestCancel, retryJob, type Job } from '@/lib/server/jobs';
import { ownedProject, projectFor } from '@/lib/server/projects';

async function load(ctx: Ctx<{ jobId: string }>) {
  const { jobId } = await ctx.params;
  const job = await getJob(jobId);
  if (!job) throw new HttpError(404, 'Job not found.');
  return job;
}

// Stage data can be large; the client only needs status per stage.
const view = (job: Job) => ({
  ...job,
  stages: Object.fromEntries(Object.entries(job.stages).map(([name, s]) => [name, { status: s.status, startedAt: s.startedAt, finishedAt: s.finishedAt, error: s.error }])),
  params: undefined,
});

export const GET = route(async (request: Request, ctx: Ctx<{ jobId: string }>) => {
  const job = await load(ctx);
  await projectFor(request, job.project_id);
  const after = Number(new URL(request.url).searchParams.get('after') ?? 0) || 0;
  return ok({ job: view(job), events: await jobEvents(job.id, after) });
});

const Action = z.object({ action: z.enum(['cancel', 'retry', 'advance']) });

export const POST = route(async (request: Request, ctx: Ctx<{ jobId: string }>) => {
  const job = await load(ctx);
  const { action } = await body(request, Action);
  // Anonymous visitors may drive and cancel their own preliminary run; retry needs an account.
  if (action === 'cancel') { await projectFor(request, job.project_id); return ok({ job: await requestCancel(job.id) }); }
  if (action === 'advance') {
    await projectFor(request, job.project_id);
    // Runs one time slice inside this request; `background` keeps it alive if the browser goes away.
    const work = advanceJob(job.id);
    background(work);
    const after = await work;
    return ok({ job: after ? view(after) : null });
  }
  await ownedProject(request, job.project_id);
  return ok({ job: await retryJob(job.id) });
});
