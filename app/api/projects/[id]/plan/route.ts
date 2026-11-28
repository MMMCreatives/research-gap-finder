
/** Preview an editable search plan before running (AI-drafted when configured, otherwise rule-based). */
import { ok, route, writeProject, type Ctx } from '@/lib/server/api';
import { aiPlan, rulePlan } from '@/lib/research/plan';
import { createComplete, llmAvailable } from '@/lib/server/llm';
import { runCeilings, planOf } from '@/lib/plans';
import { updateProject } from '@/lib/server/projects';

export const POST = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project, user } = await writeProject(request, ctx);
  const ceilings = runCeilings(project.depth, planOf(user.plan).id);
  const input = { topic: project.topic, objective: project.objective, mode: project.mode, population: project.scope.population, region: project.scope.region, methodology: project.scope.methodology, discipline: project.discipline };
  const plan = llmAvailable() ? await aiPlan(createComplete(), input, ceilings.queries, request.signal) : rulePlan(project.topic, input, ceilings.queries);
  await updateProject(project.id, { discipline: project.discipline || plan.discipline, scope: { ...project.scope, facets: plan.facets, synonyms: plan.synonyms, queries: plan.queries, inclusion: plan.inclusion, exclusion: plan.exclusion, plannedBy: plan.plannedBy, plannedAt: new Date().toISOString() } });
  return ok({ plan });
});
