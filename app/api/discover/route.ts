
/**
 * Entry point used by the homepage and public tools. Signed-in users get a saved project; anonymous
 * visitors get a bounded Quick run tied to a browser token, which is claimed when they sign in.
 */
import { z } from 'zod';
import { OSS_MODES } from '@/lib/edition';
import { body, route, idempotency } from '@/lib/server/api';
import { once } from '@/lib/server/requests';
import {
  anonToken,
  ipHash,
  setAnonToken,
  token,
  userFromRequest,
} from '@/lib/server/auth';
import {
  createProject,
} from '@/lib/server/projects';
import { enqueueJob } from '@/lib/server/jobs';
import { ANON_LIMIT, planOf } from '@/lib/plans';
import { deleteProjectData } from '@/lib/server/db';

const Schema = z.object({
  topic: z
    .string()
    .trim()
    .min(3, 'Enter a topic of at least 3 characters')
    .max(300),
  // Other task modes are part of the hosted edition.
  mode: z.enum(OSS_MODES).default('discover'),
  statement: z.string().trim().max(1500).optional(),
  depth: z.literal('quick').default('quick'),
  groups: z
    .array(z.enum(['papers', 'medical', 'preprints']))
    .max(3)
    .optional(),
});

export const POST = route(async (request: Request) => {
  const input = await body(request, Schema);
  if (input.mode === 'validate' && !input.statement)
    return Response.json({ error: 'Write the gap you want to check.' }, { status: 400 });
  const user = await userFromRequest(request);
  const anon = user ? null : (anonToken(request) ?? token());
  const depth = user ? input.depth : ANON_LIMIT.depth;
  const hash = ipHash(request);
  const { project, job, claimToken } = await once(
    idempotency(request, `discover:${user?.id ?? hash}`),
    input,
    async () => {
        const project = await createProject({
          owner: user,
          anonToken: anon,
          ipHash: hash,
          mode: input.mode,
          topic: input.topic,
          statement: input.statement ?? null,
          depth,
          scope: input.groups ? { groups: input.groups } : undefined,
        });
        // A quota failure starting the job must not leave an orphan project behind.
        const job = await enqueueJob({
          projectId: project.id,
          ownerId: user?.id ?? null,
          ipHash: hash,
          kind: 'discovery',
          depth,
          idempotencyKey: `discover:${project.id}`,
          plan: planOf(user?.plan).id,
        }).catch(async (error) => {
          await deleteProjectData(project.id);
          throw error;
        });
        return { project, job, claimToken: anon };
    },
    { userId: user?.id ?? null, project: (r) => r.project.id },
  );
  const response = Response.json({
    projectId: project.id,
    jobId: job.id,
    signedIn: Boolean(user),
    depth,
  });
  if (claimToken) setAnonToken(response, claimToken);
  return response;
});
