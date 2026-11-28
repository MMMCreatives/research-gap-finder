import 'server-only';
import { judgeChecks, type GapCandidate, type GapFoundPaper } from '@/lib/research/gapAnalysis';
import { mergeKeys, searchSources, type FoundPaper, type SourceGroup } from '@/lib/research/sources';
import { createComplete, llmAvailable } from '@/lib/llm';
import { getGap, getProject, listEvidence, saveCheck, type GapStatus, type StoredCheck } from '@/lib/store';
import { LIMITS } from './limits';

const VERDICT_STATUS: Record<StoredCheck['verdict'], GapStatus> = {
  open: 'supported',
  partly_addressed: 'partially_addressed',
  addressed: 'addressed',
  not_judged: 'provisional',
};

/**
 * Challenges one gap: runs its check searches, then asks the model whether any result addresses it.
 * A failed or unjudged check leaves the gap provisional; it never reads as an open gap. Without a
 * model the results are stored for the user to read themselves.
 */
export async function checkGap(gapId: string): Promise<StoredCheck | null> {
  const gap = await getGap(gapId);
  if (!gap) return null;
  const project = await getProject(gap.project_id);
  if (!project) return null;
  const groups = (project.groups.length ? project.groups : ['papers']) as SourceGroup[];
  const queries = (gap.checks.length ? gap.checks : [`${project.topic} ${gap.unresolved ?? gap.statement}`]).slice(0, 3);

  // The gap's own source papers state it; they cannot also address it.
  const own = new Set(
    (await listEvidence(gap.id)).flatMap((e) =>
      mergeKeys({ doi: e.paper_doi, pmid: null, arxiv_id: null, title: e.paper_title }),
    ),
  );
  const searched: StoredCheck['searched'] = [];
  const results = new Map<string, FoundPaper>();
  for (const q of queries) {
    try {
      const out = await searchSources({
        query: q,
        groups,
        filters: { fromYear: project.from_year ?? undefined, toYear: project.to_year ?? undefined },
        limit: LIMITS.checkResults,
      });
      searched.push({ query: q, found: out.papers.length, status: out.runs.some((r) => r.status === 'ok') ? 'ok' : 'failed' });
      for (const paper of out.papers) {
        const keys = mergeKeys(paper);
        if (keys.some((k) => own.has(k))) continue;
        const key = keys[0] ?? paper.id;
        if (!results.has(key)) results.set(key, paper);
      }
    } catch {
      searched.push({ query: q, found: 0, status: 'failed' });
    }
  }

  const found: GapFoundPaper[] = [...results.values()].slice(0, 15).map((p) => ({
    id: p.id,
    title: p.title,
    year: p.year,
    url: p.url ?? (p.doi ? `https://doi.org/${p.doi}` : ''),
    text: p.abstract ?? '',
  }));
  const candidate: GapCandidate = {
    type: 'stated by authors',
    statement: gap.unresolved ?? gap.statement,
    sources: [],
    basis: gap.basis ?? gap.statement,
    checks: queries,
  };
  const allFailed = searched.every((s) => s.status === 'failed');
  const [judged] = llmAvailable() && found.length && !allFailed
    ? await judgeChecks(createComplete(), [candidate], [found])
    : [null];

  // Zero results usually means a narrow query, not an open gap, so it stays unjudged (provisional).
  const verdict: StoredCheck['verdict'] = judged?.verdict ?? 'not_judged';
  const check: StoredCheck = {
    verdict,
    searched,
    found: judged ? judged.found : found.map(({ id, title, year, url }) => ({ id, title, year, url })),
    quotes: judged?.quotes ?? [],
    note: judged
      ? 'Judged by the model against the abstracts of the results. "Open" means no covering paper was identified in these searches, not that none exists.'
      : allFailed
        ? 'The searches failed, so this gap could not be checked. Try again later.'
        : !found.length
          ? 'These searches returned no results. That is not proof that no such work exists; widen the searches before relying on it.'
          : 'No model is configured, so the results were not judged. Read them to decide whether they address the gap.',
  };
  await saveCheck(gap.id, check, gap.status === 'rejected' ? 'rejected' : VERDICT_STATUS[verdict]);
  return check;
}
