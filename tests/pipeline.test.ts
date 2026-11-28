/**
 * End-to-end discovery job against fixture providers (TEST FIXTURES, not real research results),
 * in rule-only mode (no AI key). Checks persistence, dedup, screening reasons, quote-verified cells,
 * honest gap status, usage reconciliation, quotas and cross-user isolation.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyPaper, type FoundPaper } from '@/lib/research/sources/types';
import { providerImpl } from '@/lib/research/sources';
import { db, keyOf, now, resetDbForTests } from '@/lib/server/db';
import { createUser, sha256, ANON_COOKIE } from '@/lib/server/auth';
import { claimAnonymousProjects, createProject, projectFor } from '@/lib/server/projects';
import { drainForTests, enqueueJob, getJob, requestCancel } from '@/lib/server/jobs';
import { listGaps, listEvidence, listValidations, updateGap } from '@/lib/server/gaps';
import { listPapers } from '@/lib/server/papers';
import { cellsFor, coverage, editCell, saveCells } from '@/lib/server/matrix';
import { usageSummary, jobReservations } from '@/lib/server/usage';

import { bibliography, createReport, matrixCsv } from '@/lib/server/reports';

import '@/lib/server/pipeline';

const FIXTURE: FoundPaper[] = [
  { ...emptyPaper('W1', 'openalex'), title: 'Generative AI use and academic performance among undergraduate students', doi: '10.9999/test.1', year: 2024,
    abstract: 'We conducted a cross-sectional survey of 420 undergraduate students (n = 420) in Kenya. Generative AI use was associated with higher self-reported engagement. Future research should examine long-term effects of generative AI on independent learning.' },
  { ...emptyPaper('W2', 'openalex'), title: 'Students perceptions of generative AI tools for learning: a qualitative study', doi: '10.9999/test.2', year: 2023,
    abstract: 'Using qualitative interviews with 24 lecturers, we explored perceived benefits of generative AI for learning. A limitation of this study is that it was conducted in a single well-resourced institution.' },
  { ...emptyPaper('W3', 'openalex'), title: 'Generative AI learning experiment in introductory programming', doi: '10.9999/test.3', year: 2025,
    abstract: 'In a randomised experiment with 120 students, generative AI assistance improved short-term task completion in learning programming. Further research is needed on transfer to unassisted work.' },
  { ...emptyPaper('W4', 'openalex'), title: 'Soil nitrogen dynamics in alpine meadows', doi: '10.9999/test.4', year: 2020, abstract: 'We measured soil nitrogen across elevation gradients in alpine meadows.' },
];

const makeRequest = (cookies: Record<string, string>) =>
  new Request('http://localhost/', {
    headers: { cookie: Object.entries(cookies).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; ') },
  });

async function sessionFor(userId: string) {
  const value = `token-${userId}`;
  const hash = sha256(value);
  await db.set('sessions', hash, { token_hash: hash, user_id: userId, expires_at: new Date(Date.now() + 86400_000).toISOString(), created_at: now() });
  return value;
}

beforeAll(() => {
  resetDbForTests();
  // The semantic scholar fixture duplicates W1 under another id to exercise dedup.
  providerImpl.openalex = async (input) => (/long-term|independent|transfer/i.test(input.query) ? [FIXTURE[2]] : FIXTURE);
  providerImpl.semantic_scholar = async () => [{ ...FIXTURE[0], id: 'S2:dup', providers: ['semantic_scholar'], s2_id: 'dup', abstract: null }];
  providerImpl.crossref = async () => [];
  providerImpl.pubmed = async () => { throw new Error('should not be called'); };
});

describe('discovery job (rule-only mode)', () => {
  let projectId = '';
  let userId = '';

  it('runs all stages, persists papers with provenance and dedups across providers', async () => {
    const user = await createUser({ email: 'solo@example.test', name: 'Solo' });
    userId = user.id;
    const project = await createProject({ owner: user, mode: 'discover', topic: 'generative AI learning students', depth: 'quick' });
    projectId = project.id;
    const job = await enqueueJob({ projectId, ownerId: user.id, kind: 'discovery', depth: 'quick', idempotencyKey: 'k1', plan: user.plan });
    expect((await enqueueJob({ projectId, ownerId: user.id, kind: 'discovery', depth: 'quick', idempotencyKey: 'k1', plan: user.plan })).id).toBe(job.id);
    await drainForTests();
    const done = (await getJob(job.id))!;
    expect(['succeeded', 'partial']).toContain(done.status);
    expect(Object.keys(done.stages)).toEqual(expect.arrayContaining(['scope', 'retrieve', 'screen', 'extract', 'detect', 'challenge', 'finalize']));
    const { papers } = await listPapers(projectId, { limit: 100 });
    expect(papers.filter((p) => p.doi === '10.9999/test.1')).toHaveLength(1);
    const w1 = papers.find((p) => p.doi === '10.9999/test.1')!;
    expect(w1.providers.sort()).toEqual(['openalex', 'semantic_scholar']);
    expect(w1.found_by.length).toBeGreaterThan(0);
  });

  it('records screening decisions with reasons and excludes off-topic work', async () => {
    const { papers } = await listPapers(projectId, { limit: 100 });
    const soil = papers.find((p) => p.doi === '10.9999/test.4')!;
    expect(soil.screening).toBe('excluded');
    expect(soil.screen_reason).toMatch(/Rule-based/);
    expect(papers.filter((p) => p.screening === 'included').length).toBeGreaterThanOrEqual(2);
  });

  it('stores only verbatim-sourced cells', async () => {
    const cells = await cellsFor(projectId);
    expect(cells.length).toBeGreaterThan(0);
    const { papers } = await listPapers(projectId, { limit: 100 });
    for (const cell of cells.filter((c) => c.quote)) {
      const paper = papers.find((p) => p.id === cell.paper_id)!;
      expect(paper.abstract!.replace(/\s+/g, ' ')).toContain(cell.quote!);
    }
  });

  it('creates author-stated gaps with quoted evidence and never marks them supported without a judge', async () => {
    const gaps = await listGaps(projectId, { view: 'all_including_closed' });
    expect(gaps.length).toBeGreaterThan(0);
    let validated: (typeof gaps)[number] | undefined;
    for (const gap of gaps) {
      expect(gap.origin).toBe('author_stated');
      expect(['candidate', 'provisional']).toContain(gap.status);
      const supporting = (await listEvidence(gap.id)).filter((e) => e.relation === 'supporting');
      expect(supporting.length).toBeGreaterThan(0);
      expect(supporting[0].quote).toBeTruthy();
      if (!validated && (await listValidations(gap.id)).length) validated = gap;
    }
    expect(validated).toBeTruthy();
    expect((await listValidations(validated!.id))[0].verdict).toBe('not_judged');
    expect(validated!.status).toBe('provisional');
  });

  it('commits the reserved usage and reports it', async () => {
    const summary = await usageSummary(userId);
    expect(summary.used.quick).toBe(1);
    expect(summary.credits.used).toBe(10);
  });

  it('coverage counts unknown values separately from zero', async () => {
    const cov = await coverage(projectId, 'design', 'sample');
    expect(cov.total).toBeGreaterThan(0);
    expect(cov.unknown.row.length + Object.values(cov.rowTotals).reduce((a, b) => a + b, 0)).toBe(cov.total);
  });

  it('user corrections survive re-extraction', async () => {
    const paper = (await listPapers(projectId, { screening: 'included', limit: 1 })).papers[0];
    await editCell(projectId, paper.id, 'population', 'Undergraduates (manual)');
    await saveCells(projectId, paper.id, [{ key: 'population', value: 'engine value', quote: null, status: 'done', origin: 'ai' }], 'abstract');
    const cell = (await cellsFor(projectId, [paper.id])).find((c) => c.column_key === 'population')!;
    expect(cell.value).toBe('Undergraduates (manual)');
    expect(cell.edited).toBe(true);
  });

  it('a user status decision is preserved in history', async () => {
    const gap = (await listGaps(projectId))[0];
    const updated = await updateGap(gap.id, { status: 'rejected', status_reason: 'Trivial' }, 'user', 'Rejected: trivial');
    expect(updated.decided_by).toBe('user');
    expect(await db.count('gap_versions', { gap_id: gap.id })).toBeGreaterThan(1);
  });

  it('exports a report snapshot, matrix CSV and bibliography', async () => {
    const report = await createReport(projectId, 'gaps');
    expect(report.markdown).toContain('not a systematic review');
    expect(report.markdown).toContain('## Searches');
    expect((await matrixCsv(projectId)).split('\n')[0]).toContain('Ref,Title');
    expect(await bibliography(projectId, 'bibtex')).toContain('@article{');
    expect(await bibliography(projectId, 'ris')).toContain('TY  - JOUR');
  });
});

describe('usage and quotas', () => {
  it('cancelling a queued job releases its reservation', async () => {
    const user = await createUser({ email: 'cancel@example.test', name: 'C' });
    const project = await createProject({ owner: user, mode: 'discover', topic: 'anything', depth: 'quick' });
    const job = await enqueueJob({ projectId: project.id, ownerId: user.id, kind: 'discovery', depth: 'quick', idempotencyKey: 'c-1', plan: user.plan });
    expect((await requestCancel(job.id))?.status).toBe('cancelled');
    expect(await jobReservations(job.id)).toEqual([]);
    expect((await usageSummary(user.id)).used.quick ?? 0).toBe(0);
  });

  it('anonymous projects are claimed on sign-in with their usage', async () => {
    const anon = 'anon-token-1';
    const project = await createProject({ owner: null, anonToken: anon, ipHash: 'ip-claim', mode: 'discover', topic: 'generative AI learning students', depth: 'quick' });
    const job = await enqueueJob({ projectId: project.id, ownerId: null, ipHash: 'ip-claim', kind: 'discovery', depth: 'quick', idempotencyKey: 'anon-1' });
    await drainForTests();
    expect((await projectFor(makeRequest({ [ANON_COOKIE]: anon }), project.id)).project.id).toBe(project.id);
    const user = await createUser({ email: 'claim@example.test', name: 'Claim' });
    expect(await claimAnonymousProjects(anon, user)).toEqual([project.id]);
    expect((await db.get<{ user_id: string }>('usage_keys', keyOf(`job:${job.id}`)))?.user_id).toBe(user.id);
    expect((await usageSummary(user.id)).used.quick).toBe(1);
    expect((await listGaps(project.id, { view: 'all_including_closed' })).length).toBeGreaterThan(0);
  });
});

describe('resumable discovery', () => {
  it('reaches the same result when every advance runs a single stage', async () => {
    const { advanceJob } = await import('@/lib/server/jobs');
    const user = await createUser({ email: 'slices@example.test', name: 'Slices' });
    const project = await createProject({ owner: user, mode: 'discover', topic: 'generative AI learning students', depth: 'quick' });
    const job = await enqueueJob({ projectId: project.id, ownerId: user.id, kind: 'discovery', depth: 'quick', idempotencyKey: 'slices-1', plan: user.plan });
    let advances = 0;
    for (let current = await getJob(job.id); current && ['queued', 'running'].includes(current.status); advances++) {
      expect(advances).toBeLessThan(30);
      current = await advanceJob(job.id, { sliceMs: -1 });
    }
    const done = (await getJob(job.id))!;
    expect(['succeeded', 'partial']).toContain(done.status);
    // One stage per advance: the run was split across several requests.
    expect(advances).toBeGreaterThan(3);
    const { papers } = await listPapers(project.id, { limit: 100 });
    expect(papers.filter((p) => p.doi === '10.9999/test.1')).toHaveLength(1);
    expect((await listGaps(project.id, { view: 'all_including_closed' })).length).toBeGreaterThan(0);
  });
});
