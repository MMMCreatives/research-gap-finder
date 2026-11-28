import { connection } from 'next/server';
import { z } from 'zod';
import { SOURCE_GROUPS } from '@/lib/research/sources';
import { body, route } from '@/lib/http';
import { createProject, listProjects } from '@/lib/store';

export const GET = route(async () => {
  await connection();
  return Response.json({ projects: await listProjects() });
});

const year = z.number().int().min(1900).max(2100).nullable().optional();
const NewProject = z
  .object({
    topic: z.string().trim().min(3, 'Describe the topic in a few words').max(300),
    title: z.string().trim().max(160).optional(),
    mode: z.enum(['discover', 'validate']).default('discover'),
    statement: z.string().trim().max(1000).nullable().optional(),
    groups: z.array(z.enum(SOURCE_GROUPS)).min(1).default(['papers']),
    from_year: year,
    to_year: year,
  })
  .refine((p) => p.mode !== 'validate' || (p.statement?.length ?? 0) >= 10, {
    message: 'Write the gap you want to validate (at least 10 characters)',
    path: ['statement'],
  });

export const POST = route(async (request) => {
  const input = await body(request, NewProject);
  const project = await createProject({ ...input, title: input.title || input.topic.slice(0, 120) });
  return Response.json({ project }, { status: 201 });
});
