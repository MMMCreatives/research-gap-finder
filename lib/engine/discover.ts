import 'server-only';
import { basisKey, describeGaps } from '@/lib/research/detect';
import { aiCells, DEFAULT_COLUMNS, factsFromCells, GAP_SIGNAL_COLUMNS, ruleCells } from '@/lib/research/extraction';
import { evidenceMap, gapQuoteInText, proposeGaps, type GapPaper } from '@/lib/research/gapAnalysis';
import { aiPlan, rulePlan } from '@/lib/research/plan';
import { aiScreen, ruleScreen } from '@/lib/research/screen';
import { signalGaps } from '@/lib/research/signals';
import { searchSources, type SourceGroup } from '@/lib/research/sources';
import { createComplete, llmAvailable } from '@/lib/llm';
import {
  addEvidence,
  createGap,
  finishRun,
  gapKeys,
  getProject,
  getRun,
  listCells,
  listPapers,
  pendingExtraction,
  readableText,
  refOf,
  runLog,
  runStage,
  saveCells,
  setPaperStatus,
  setScope,
  touchProject,
  upsertPaper,
  type Paper,
  type Scope,
} from '@/lib/store';
import { checkGap } from './check';
import { LIMITS, mapLimit } from './limits';

/** Every extraction covers the default matrix plus the columns the gap signal detectors read. */
export const COLUMNS = [...DEFAULT_COLUMNS, ...GAP_SIGNAL_COLUMNS];
/** Columns shown in the basic matrix. */
export const VISIBLE_COLUMNS = DEFAULT_COLUMNS;

/**
 * The quick discovery run: plan the search, search scholarly sources, screen abstracts, extract a
 * source-linked matrix, then detect gap candidates. Each stage is logged so the UI can show
 * progress. Without a model every stage uses its rule-based path and says so.
 */
export async function runDiscovery(runId: string): Promise<void> {
  const run = await getRun(runId);
  if (!run) return;
  try {
    const project = await getProject(run.project_id);
    if (!project) throw new Error('Project not found.');
    const ai = llmAvailable();
    const complete = createComplete();
    const groups = (project.groups.length ? project.groups : ['papers']) as SourceGroup[];
    const filters = { fromYear: project.from_year ?? undefined, toYear: project.to_year ?? undefined };

    // 1. Plan
    await runStage(runId, 'plan', ai ? 'Planning searches with the model' : 'Planning searches with rules (no model configured)');
    const plan = ai
      ? await aiPlan(complete, { topic: project.topic, mode: project.mode, objective: project.statement }, LIMITS.queries)
      : rulePlan(project.topic, {}, LIMITS.queries);
    const scope: Scope = {
      facets: plan.facets,
      queries: plan.queries.slice(0, LIMITS.queries),
      inclusion: plan.inclusion,
      exclusion: plan.exclusion,
      plannedBy: plan.plannedBy,
    };
    if (project.mode === 'validate' && project.statement) scope.queries = [...new Set([...scope.queries, `${project.topic} ${project.statement}`.slice(0, 300)])].slice(0, LIMITS.queries + 1);
    await setScope(project.id, scope);
    await runLog(runId, `${scope.queries.length} queries planned (${plan.plannedBy})`);

    // 2. Search
    await runStage(runId, 'search', `Searching ${groups.join(', ')}`);
    let added = (await listPapers(project.id)).length;
    for (const q of scope.queries) {
      if (added >= LIMITS.papers) break;
      const result = await searchSources({ query: q, groups, filters, limit: LIMITS.perQuery });
      const failed = result.runs.filter((r) => r.status === 'failed').map((r) => r.provider);
      let fresh = 0;
      for (const found of result.papers) {
        if (added >= LIMITS.papers) break;
        const { created } = await upsertPaper(project.id, found, 'search');
        if (created) {
          fresh++;
          added++;
        }
      }
      await runLog(runId, `"${q}": ${result.papers.length} results, ${fresh} new${failed.length ? `; unavailable: ${failed.join(', ')}` : ''}`);
    }

    // 3. Screen
    const pending = await listPapers(project.id, 'pending');
    if (pending.length) {
      await runStage(runId, 'screen', `Screening ${pending.length} abstracts`);
      const inputs = pending.map((p) => ({ id: p.id, title: p.title, abstract: p.abstract, is_retracted: p.is_retracted }));
      const decisions = ai
        ? await aiScreen(complete, { topic: project.topic, inclusion: scope.inclusion, exclusion: scope.exclusion }, inputs, scope.facets)
        : ruleScreen(project.topic, scope.facets, inputs);
      let included = 0;
      for (const d of decisions) {
        await setPaperStatus(d.id, d.decision, d.reason, d.relevance);
        if (d.decision === 'included') included++;
      }
      await runLog(runId, `${included} of ${pending.length} papers included`);
    }

    // 4. Extract the matrix
    const toExtract = await pendingExtraction(project.id, LIMITS.extract);
    if (toExtract.length) {
      await runStage(runId, 'extract', `Extracting the evidence matrix from ${toExtract.length} papers`);
      await mapLimit(toExtract, LIMITS.concurrency, async (paper) => {
        const readable = await readableText(paper.id);
        const input = { id: paper.id, title: paper.title, text: readable.text, basis: readable.basis };
        const cells = ai ? await aiCells(complete, input, COLUMNS) : ruleCells(input, COLUMNS);
        await saveCells(paper.id, cells, readable.basis);
      });
    }

    // 5. Detect gaps
    await runStage(runId, 'gaps', 'Detecting gap candidates');
    const created = await detectGaps(project.id, project.topic, project.mode, project.statement, ai);
    await runLog(runId, `${created.length} gap candidate${created.length === 1 ? '' : 's'} recorded`);

    // 6. Validate mode: check the user's own gap right away.
    if (project.mode === 'validate' && created[0]?.origin === 'user') {
      await runStage(runId, 'check', 'Checking your gap against new searches');
      await checkGap(created[0].id);
    }
    await touchProject(project.id);
    await finishRun(runId, null);
  } catch (error) {
    console.error('[run]', error);
    await finishRun(runId, error instanceof Error ? error.message : 'The run failed.');
  }
}

async function detectGaps(projectId: string, topic: string, mode: string, statement: string | null, ai: boolean) {
  const complete = createComplete();
  const papers = await listPapers(projectId, 'included');
  const cells = await listCells(projectId);
  const byPaper = new Map<string, Map<string, { value: string | null; quote: string | null; status: string }>>();
  for (const cell of cells) {
    const map = byPaper.get(cell.paper_id) ?? new Map();
    map.set(cell.column_key, cell);
    byPaper.set(cell.paper_id, map);
  }

  const sample: GapPaper[] = [];
  const refs = new Map<number, string>();
  const paperByN = new Map<number, Paper>();
  const textByN = new Map<number, string>();
  for (const [i, paper] of papers.entries()) {
    if (!byPaper.has(paper.id)) continue;
    const readable = await readableText(paper.id);
    if (!readable.text) continue;
    const n = i + 1;
    sample.push({ n, id: paper.id, title: paper.title, year: paper.year, text: readable.text, basis: readable.basis });
    refs.set(n, refOf(paper));
    paperByN.set(n, paper);
    textByN.set(n, readable.text);
  }
  const facts = sample.map((p) => {
    const paper = paperByN.get(p.n)!;
    return factsFromCells(p.n, byPaper.get(p.id) ?? new Map(), {
      year: paper.year,
      preprint: paper.is_preprint,
      fields: paper.fields,
      basis: p.basis,
    });
  });
  const map = evidenceMap(facts);
  const existing = await gapKeys(projectId);
  const created: { id: string; origin: string }[] = [];

  // Validate mode: the user's own statement becomes the first gap to check.
  if (mode === 'validate' && statement && !existing.has(basisKey(statement))) {
    const gap = await createGap(projectId, {
      basis_key: basisKey(statement),
      title: statement.slice(0, 160),
      statement,
      origin: 'user',
      types: ['knowledge'],
      conditions: ['insufficient'],
      known: null,
      unresolved: statement,
      why_matters: null,
      blocks: null,
      boundaries: 'Your statement, checked against the papers retrieved in this project.',
      basis: statement,
      checks: [`${topic} ${statement}`.slice(0, 300), statement.slice(0, 300)],
      described_by: 'user',
    });
    if (gap) {
      created.push({ id: gap.id, origin: 'user' });
      existing.add(basisKey(statement));
    }
  }

  if (!sample.length) return created;

  // Rule-based signals share the candidate ceiling with model proposals (up to half the slots).
  const signals = signalGaps(topic, facts, { checks: 2 }).filter((s) => !existing.has(basisKey(s.basis)));
  const reserved = Math.min(signals.length, Math.max(1, Math.floor(LIMITS.gaps / 2)));
  const proposed = ai
    ? await proposeGaps(complete, topic, sample, facts, map, undefined, { min: 0, max: Math.max(1, LIMITS.gaps - reserved), checks: 2 })
    : [];
  const candidates = [...proposed, ...signals.slice(0, Math.max(0, LIMITS.gaps - proposed.length))];
  const described = await describeGaps(complete, { topic, mode: mode === 'validate' ? 'validate' : 'discover', candidates, refs });

  for (const d of described) {
    const key = basisKey(d.candidate.basis);
    if (existing.has(key)) continue;
    existing.add(key);
    const gap = await createGap(projectId, {
      basis_key: key,
      title: d.title,
      statement: d.statement,
      origin: d.origin,
      types: d.types,
      conditions: d.conditions,
      known: d.known,
      unresolved: d.unresolved,
      why_matters: d.why_matters,
      blocks: d.blocks,
      boundaries: d.boundaries,
      basis: d.candidate.basis,
      checks: d.candidate.checks,
      described_by: d.describedBy,
    });
    if (!gap) continue;
    for (const n of d.candidate.sources) {
      const paper = paperByN.get(n);
      if (!paper) continue;
      const isQuote = gapQuoteInText(d.candidate.basis, textByN.get(n) ?? '');
      await addEvidence(gap.id, {
        paper_id: paper.id,
        quote: isQuote ? d.candidate.basis : null,
        basis: sample.find((s) => s.n === n)?.basis ?? 'abstract',
        note: isQuote ? null : `Coverage count: ${d.candidate.basis}`,
      });
    }
    created.push({ id: gap.id, origin: gap.origin });
  }
  return created;
}
