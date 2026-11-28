/**
 * End-to-end over real Postgres (PGlite) with the scholarly APIs faked and no model configured:
 * migration, the full discovery run, imports, matrix edits, gap checks and exports.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setDatabase } from '@/lib/db';
import { runDiscovery } from '@/lib/engine/discover';
import { checkGap } from '@/lib/engine/check';
import { bibtex, exportFile, matrixCsv, ris } from '@/lib/export';
import { importBibliography, parseBibliography } from '@/lib/intake';
import { emptyPaper, providerImpl, type FoundPaper } from '@/lib/research/sources';
import {
  createProject,
  createRun,
  editCell,
  getGap,
  getRun,
  listCells,
  listEvidence,
  listGaps,
  listPapers,
  saveCells,
  upsertPaper,
} from '@/lib/store';

let pg: PGlite;

const fixture = (i: number, over: Partial<FoundPaper> = {}): FoundPaper => ({
  ...emptyPaper(`W${i}`, 'openalex'),
  title: `Remote work and sleep quality among employees: study ${i}`,
  doi: `10.1234/remote.${i}`,
  year: 2018 + (i % 5),
  authors: [{ name: `Author ${i} Smith` }, { name: 'Co Author' }],
  venue: 'Journal of Occupational Health',
  abstract: `This cross-sectional survey examined remote work and sleep quality among 412 employees. Data were collected in the United States. Remote work was associated with longer sleep duration. A limitation of this study is the reliance on self-reported sleep measures. Future research should examine remote work and sleep quality among shift workers.`,
  cited_by_count: 10 * i,
  ...over,
});

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(await readFile(path.join(import.meta.dirname, '..', 'db', 'migrations', '001_init.sql'), 'utf8'));
  setDatabase({ query: (text, params) => pg.query(text, params as unknown[]) as never });
});

afterAll(async () => {
  setDatabase(null);
  await pg.close();
});

beforeEach(() => {
  const none = async () => [];
  Object.assign(providerImpl, {
    openalex: async () => Array.from({ length: 8 }, (_v, i) => fixture(i + 1)),
    semantic_scholar: none,
    crossref: none,
    pubmed: none,
    europepmc: none,
    arxiv: none,
    openreview: none,
  });
});

describe('discovery run (rules only)', () => {
  it('plans, searches, screens, extracts and records source-linked gaps', async () => {
    const project = await createProject({ title: 'Remote work', topic: 'remote work and sleep quality', mode: 'discover', groups: ['papers'] });
    const run = await createRun(project.id, false);
    await runDiscovery(run.id);

    const done = (await getRun(run.id))!;
    expect(done.error).toBeNull();
    expect(done.status).toBe('done');
    expect(done.log.length).toBeGreaterThan(3);

    const papers = await listPapers(project.id);
    expect(papers).toHaveLength(8); // the same 8 papers come back for every query and are merged
    const included = papers.filter((p) => p.status === 'included');
    expect(included.length).toBeGreaterThan(0);

    const cells = await listCells(project.id);
    const future = cells.find((c) => c.column_key === 'future_work' && c.status === 'done');
    expect(future?.quote).toContain('Future research should examine');

    const gaps = await listGaps(project.id);
    expect(gaps.length).toBeGreaterThan(0);
    for (const gap of gaps) expect(gap.basis).toBeTruthy();
    // Every quoted piece of evidence appears verbatim in its paper.
    const evidence = await listEvidence(gaps[0].id);
    expect(evidence.length).toBeGreaterThan(0);
    for (const e of evidence.filter((e) => e.quote)) {
      const paper = papers.find((p) => p.id === e.paper_id)!;
      expect(paper.abstract!.replace(/\s+/g, ' ')).toContain(e.quote);
    }

    // A second run does not duplicate gaps.
    const again = await createRun(project.id, false);
    await runDiscovery(again.id);
    expect((await listGaps(project.id)).length).toBe(gaps.length);
  });

  it('validate mode records the user gap first and checks it without inventing a verdict', async () => {
    const statement = 'Few studies examine sleep quality of remote shift workers in low-income countries.';
    const project = await createProject({ title: 'Validate', topic: 'remote work and sleep quality', mode: 'validate', statement, groups: ['papers'] });
    const run = await createRun(project.id, false);
    await runDiscovery(run.id);
    expect((await getRun(run.id))!.status).toBe('done');
    const gaps = await listGaps(project.id);
    const mine = gaps.find((g) => g.origin === 'user')!;
    expect(mine.statement).toBe(statement);
    // No model: the check stores what it found but never calls the gap open.
    expect(mine.check_result?.verdict).toBe('not_judged');
    expect(mine.status).toBe('provisional');
    expect(mine.check_result!.found.length).toBeGreaterThan(0);
  });

  it('a check whose searches all fail stays provisional', async () => {
    const project = await createProject({ title: 'Fail', topic: 'remote work and sleep quality', mode: 'discover', groups: ['papers'] });
    const run = await createRun(project.id, false);
    await runDiscovery(run.id);
    const [gap] = await listGaps(project.id);
    const down = async () => {
      throw new Error('down');
    };
    Object.assign(providerImpl, { openalex: down, semantic_scholar: down, crossref: down });
    const check = await checkGap(gap.id);
    expect(check!.searched.every((s) => s.status === 'failed')).toBe(true);
    expect((await getGap(gap.id))!.status).toBe('provisional');
  });
});

describe('papers, matrix and exports', () => {
  it('merges the same paper found by DOI and by title', async () => {
    const project = await createProject({ title: 'Dedupe', topic: 'x topic', mode: 'discover', groups: ['papers'] });
    const a = await upsertPaper(project.id, fixture(1, { abstract: null }), 'search');
    const b = await upsertPaper(project.id, fixture(1, { doi: null, id: 'S2:1', providers: ['semantic_scholar'] }), 'search');
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.paper.id).toBe(a.paper.id);
    expect(b.paper.abstract).toContain('cross-sectional'); // the later record filled the missing abstract
  });

  it('imports BibTeX and RIS and round-trips them on export', async () => {
    const project = await createProject({ title: 'Import', topic: 'x topic', mode: 'discover', groups: ['papers'] });
    const bib = `@article{a1, title = {Sleep {and} remote work}, author = {Ann Lee and Bo Kim}, year = {2021}, doi = {10.1/abc}}
@article{a2, title = "Telework in Kenya", author = "Wanjiru Otieno", year = 2023}`;
    expect(parseBibliography(bib, 'bibtex').map((p) => p.title)).toEqual(['Sleep and remote work', 'Telework in Kenya']);
    const result = await importBibliography(project.id, bib, 'bibtex');
    expect(result).toEqual({ records: 2, created: 2 });
    const papers = await listPapers(project.id, 'included');
    expect(papers).toHaveLength(2);
    expect(bibtex(papers)).toContain('doi = {10.1/abc}');
    const reimported = parseBibliography(ris(papers), 'ris');
    expect(reimported.map((p) => p.title).sort()).toEqual(['Sleep and remote work', 'Telework in Kenya']);
  });

  it('keeps user corrections over later extractions and escapes CSV formulas', async () => {
    const project = await createProject({ title: 'Matrix', topic: 'x topic', mode: 'discover', groups: ['papers'] });
    const { paper } = await upsertPaper(project.id, fixture(2), 'doi');
    await pg.query(`UPDATE papers SET status = 'included' WHERE id = $1`, [paper.id]);
    await editCell(paper.id, 'aim', '=HYPERLINK("bad")');
    await saveCells(paper.id, [{ key: 'aim', value: 'model value', quote: 'q', status: 'done', origin: 'ai' }], 'abstract');
    const cell = (await listCells(project.id)).find((c) => c.column_key === 'aim')!;
    expect(cell.value).toBe('=HYPERLINK("bad")');
    expect(cell.edited).toBe(true);
    const csv = await matrixCsv(project.id);
    expect(csv).toContain(`"'=HYPERLINK(""bad"")"`);
  });

  it('writes a gap report that states its limits', async () => {
    const project = await createProject({ title: 'Report', topic: 'remote work and sleep quality', mode: 'discover', groups: ['papers'] });
    await runDiscovery((await createRun(project.id, false)).id);
    const file = await exportFile(project.id, 'markdown');
    expect(file.name).toBe('report-gaps.md');
    expect(file.body).toContain('# Research gaps: Report');
    expect(file.body).toContain('not proof that no such work exists');
  });
});
