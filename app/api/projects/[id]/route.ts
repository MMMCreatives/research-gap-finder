
import { z } from 'zod';
import {
  body,
  ok,
  readProject,
  route,
  writeProject,
  type Ctx,
} from '@/lib/server/api';
import { projectCounts, updateProject } from '@/lib/server/projects';
import { listJobs } from '@/lib/server/jobs';
import { llmAvailable } from '@/lib/server/llm';
import { deleteProjectData } from '@/lib/server/db';
import { listGaps } from '@/lib/server/gaps';

export const GET = route(
  async (request: Request, ctx: Ctx<{ id: string }>) => {
    const { project, user } = await readProject(request, ctx);
    const gaps = await listGaps(project.id);
    return ok({
      project,
      ...(await projectCounts(project.id)),
      jobs: await listJobs(project.id, 10),
      ai: llmAvailable(),
      access: user && project.owner_id === user.id ? 'owner' : 'anonymous',
      topGaps: gaps
        .sort(
          (a, b) => b.evidenceCounts.supporting - a.evidenceCounts.supporting,
        )
        .slice(0, 5),
    });
  },
);

const Patch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  objective: z.string().trim().max(1000).nullable().optional(),
  discipline: z.string().trim().max(80).nullable().optional(),
  level: z.string().max(30).nullable().optional(),
  depth: z.literal('quick').optional(),
  archived: z.boolean().optional(),
  scope: z
    .object({
      facets: z.array(z.string().max(80)).max(20),
      synonyms: z.array(z.string().max(80)).max(30),
      queries: z.array(z.string().trim().min(2).max(250)).max(40),
      inclusion: z.array(z.string().max(300)).max(10),
      exclusion: z.array(z.string().max(300)).max(10),
      groups: z
        .array(z.enum(['papers', 'medical', 'preprints']))
        .min(1)
        .max(3),
      fromYear: z.number().int().min(1800).max(2100).nullable().optional(),
      toYear: z.number().int().min(1800).max(2100).nullable().optional(),
      population: z.string().max(200).optional(),
      region: z.string().max(200).optional(),
      methodology: z.string().max(200).optional(),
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

export const PATCH = route(
  async (request: Request, ctx: Ctx<{ id: string }>) => {
    const { project } = await writeProject(request, ctx);
    const input = await body(request, Patch);
    const { archived, scope, ...rest } = input;
    await updateProject(project.id, {
      ...rest,
      ...(archived !== undefined ? { archived: archived ? 1 : 0 } : {}),
      ...(scope
        ? {
            scope: {
              ...project.scope,
              ...scope,
              plannedBy: 'user',
              plannedAt: new Date().toISOString(),
            },
          }
        : {}),
    });
    return ok({ ok: true });
  },
);

export const DELETE = route(
  async (request: Request, ctx: Ctx<{ id: string }>) => {
    const { project } = await writeProject(request, ctx);
    const { deleteUploads } = await import('@/lib/server/intake');
    await deleteUploads(project.id);
    // Every dependent document (papers, gaps, jobs, request keys, …) and the project itself.
    await deleteProjectData(project.id);
    return ok({ deleted: true });
  },
);
