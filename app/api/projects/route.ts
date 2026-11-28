
import { z } from 'zod';
import { OSS_MODES } from '@/lib/edition';
import { body, idempotency, ok, route } from '@/lib/server/api';
import { requireUser } from '@/lib/server/auth';
import {
  createProject,
  listProjects,
} from '@/lib/server/projects';
import { enqueueJob } from '@/lib/server/jobs';
import { deleteProjectData } from '@/lib/server/db';
import { once } from '@/lib/server/requests';

export const GET = route(async (request: Request) => {
  const user = await requireUser(request);
  const archived = new URL(request.url).searchParams.get('archived') === '1';
  return ok({ projects: await listProjects(user.id, archived) });
});

const Schema = z.object({
  topic: z.string().trim().min(3).max(300),
  title: z.string().trim().max(200).optional(),
  // Other task modes are part of the hosted edition.
  mode: z.enum(OSS_MODES).default('discover'),
  objective: z.string().trim().max(1000).optional(),
  statement: z.string().trim().max(1500).optional(),
  discipline: z.string().trim().max(80).optional(),
  level: z
    .enum(['undergraduate', 'masters', 'phd', 'academic', 'independent'])
    .optional(),
  // Deep and comprehensive (full-text) runs are part of the hosted edition.
  depth: z.literal('quick').default('quick'),
  start: z.boolean().default(true),
  scope: z
    .object({
      groups: z
        .array(z.enum(['papers', 'medical', 'preprints']))
        .min(1)
        .max(3)
        .optional(),
      fromYear: z.number().int().min(1800).max(2100).nullable().optional(),
      toYear: z.number().int().min(1800).max(2100).nullable().optional(),
      population: z.string().max(200).optional(),
      region: z.string().max(200).optional(),
      methodology: z.string().max(200).optional(),
      inclusion: z.array(z.string().max(300)).max(10).optional(),
      exclusion: z.array(z.string().max(300)).max(10).optional(),
      queries: z.array(z.string().trim().min(2).max(250)).max(40).optional(),
      constraints: z
        .object({
          time: z.string().max(200).optional(),
          budget: z.string().max(200).optional(),
          dataAccess: z.string().max(200).optional(),
          skills: z.string().max(200).optional(),
          ethics: z.string().max(200).optional(),
        })
        .optional(),
    })
    .optional(),
});

export const POST = route(async (request: Request) => {
  const user = await requireUser(request);
  const input = await body(request, Schema);
  const key = idempotency(request, `create:${user.id}`);
  const result = await once(
    key,
    input,
    async () => {
      const scope = {
        ...input.scope,
        ...(input.scope?.queries?.length ? { plannedBy: 'user' as const } : {}),
      };
      const project = await createProject({
        owner: user,
        mode: input.mode,
        topic: input.topic,
        title: input.title,
        objective: input.objective,
        statement: input.statement,
        discipline: input.discipline,
        level: input.level ?? user.level,
        depth: input.depth,
        scope,
      });
      // A quota failure starting the job must not leave an orphan project behind.
      const job = input.start
        ? await enqueueJob({
            projectId: project.id,
            ownerId: user.id,
            kind: 'discovery',
            depth: input.depth,
            idempotencyKey: key,
            plan: user.plan,
          }).catch(async (error) => {
            await deleteProjectData(project.id);
            throw error;
          })
        : null;
      return { project, job };
    },
    { userId: user.id, project: (r) => r.project.id },
  );
  return ok(result, { status: 201 });
});
