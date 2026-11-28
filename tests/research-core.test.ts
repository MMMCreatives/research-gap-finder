import { describe, expect, it } from 'vitest';
import { mergeResults, applyFilters, mergeKeys } from '@/lib/research/sources';
import { emptyPaper, type FoundPaper } from '@/lib/research/sources/types';
import { doiKey, titleKey } from '@/lib/research/sources/classify';
import { parseJatsSections, parsePubmedXml, reconstructAbstract } from '@/lib/research/sources/providers';
import { evidenceMap, gapQuoteInText, judgeChecks, proposeGaps, type GapFacts } from '@/lib/research/gapAnalysis';
import { aiCells, factsFromCells, ruleCells, DEFAULT_COLUMNS } from '@/lib/research/extraction';
import { lexicalRelevance, ruleScreen } from '@/lib/research/screen';
import { gradeFor } from '@/lib/research/taxonomy';
import { parseJson } from '@/lib/research/ai';

const paper = (over: Partial<FoundPaper>): FoundPaper => ({ ...emptyPaper(over.id ?? 'x', over.providers?.[0] ?? 'openalex'), ...over });

describe('dedup and provenance', () => {
  it('merges records by DOI across providers and keeps both providers', () => {
    const a = paper({ id: 'W1', title: 'Generative AI and learning outcomes in universities', doi: '10.1/abc', providers: ['openalex'], abstract: 'short' });
    const b = paper({ id: 'S2:1', title: 'Generative AI and Learning Outcomes in Universities', doi: 'https://doi.org/10.1/ABC', providers: ['semantic_scholar'], abstract: 'a much longer abstract text' });
    const merged = mergeResults([[a], [b]]);
    expect(merged).toHaveLength(1);
    expect(merged[0].providers.sort()).toEqual(['openalex', 'semantic_scholar']);
    expect(merged[0].abstract).toBe('a much longer abstract text');
  });

  it('merges by normalized title when DOIs are missing', () => {
    const merged = mergeResults([[paper({ id: 'a', title: 'Remote work and sleep among call centre staff' })], [paper({ id: 'b', title: 'Remote Work and Sleep Among Call-Centre Staff', providers: ['semantic_scholar'] })]]);
    expect(merged).toHaveLength(1);
  });

  it('builds stable identity keys and normalizes DOIs', () => {
    expect(doiKey('https://doi.org/10.1000/XYZ')).toBe('10.1000/xyz');
    expect(doiKey('not a doi')).toBeNull();
    expect(mergeKeys({ doi: '10.1234/a', pmid: '42', arxiv_id: '2101.00001v2', title: 'short' })).toEqual(['doi:10.1234/a', 'pmid:42', 'arxiv:2101.00001']);
    expect(titleKey('Éducation: AI!')).toBe('educationai');
  });

  it('drops retracted papers by default and keeps unknown years out of year filters', () => {
    const list = [paper({ id: '1', is_retracted: true }), paper({ id: '2', year: null }), paper({ id: '3', year: 2022 })];
    expect(applyFilters(list, {}).map((p) => p.id)).toEqual(['2', '3']);
    expect(applyFilters(list, { fromYear: 2020 }).map((p) => p.id)).toEqual(['3']);
  });
});

describe('provider parsing', () => {
  it('rebuilds OpenAlex abstracts', () => {
    expect(reconstructAbstract({ AI: [0], helps: [1], students: [2] })).toBe('AI helps students');
  });
  it('parses PubMed XML ids without picking up reference DOIs', () => {
    const xml = `<PubmedArticle><MedlineCitation><PMID>123</PMID><Article><ArticleTitle>Trial of X</ArticleTitle><Abstract><AbstractText>Body.</AbstractText></Abstract></Article></MedlineCitation>
      <PubmedData><ArticleIdList><ArticleId IdType="doi">10.5555/own</ArticleId></ArticleIdList><ReferenceList><Reference><ArticleIdList><ArticleId IdType="doi">10.9999/ref</ArticleId></ArticleIdList></Reference></ReferenceList></PubmedData></PubmedArticle>`;
    const [p] = parsePubmedXml(xml);
    expect(p.pmid).toBe('123');
    expect(p.doi).toBe('10.5555/own');
  });
  it('parses JATS full text into titled sections', () => {
    const xml = '<article><body><sec><title>Methods</title><p>We surveyed four hundred and twenty undergraduate students in two universities.</p></sec><sec><title>Discussion</title><p>Future research should follow students for longer than one semester to test durability.</p></sec></body></article>';
    const sections = parseJatsSections(xml);
    expect(sections.map((s) => s.heading)).toEqual(['Methods', 'Discussion']);
  });
});

describe('quote fidelity and extraction', () => {
  const text = 'We conducted a cross-sectional survey of 420 undergraduate students (n = 420) in Kenya. A limitation of this study is its short duration. Future research should examine long-term effects.';
  it('accepts only verbatim quotes (whitespace-normalized, case-exact)', () => {
    expect(gapQuoteInText('Future research should examine long-term effects.', text)).toBe(true);
    expect(gapQuoteInText('future research should examine long-term effects.', text)).toBe(false);
    expect(gapQuoteInText('Future   research should\nexamine', text)).toBe(true);
    expect(gapQuoteInText('', text)).toBe(false);
  });

  it('rule extraction finds only literal fields and marks the rest not extracted', () => {
    const cells = ruleCells({ id: 'p', title: 't', text, basis: 'abstract' }, DEFAULT_COLUMNS);
    const by = Object.fromEntries(cells.map((c) => [c.key, c]));
    expect(by.design.value).toBe('cross-sectional survey');
    expect(by.sample.value).toMatch(/n = 420|420 undergraduate/);
    expect(by.future_work.quote).toContain('Future research should');
    expect(by.population.status).toBe('not_extracted');
    for (const c of cells.filter((c) => c.quote)) expect(gapQuoteInText(c.quote!, text)).toBe(true);
  });

  it('AI extraction discards values whose quotes are not in the text', async () => {
    const complete = async () => JSON.stringify({ cells: [
      { key: 'design', value: 'cross-sectional survey', quote: 'We conducted a cross-sectional survey of 420 undergraduate students' },
      { key: 'population', value: 'graduate nurses', quote: 'a sample of graduate nurses' },
      { key: 'findings', value: null, quote: null },
    ] });
    const cells = await aiCells(complete, { id: 'p', title: 't', text, basis: 'abstract' }, DEFAULT_COLUMNS.filter((c) => ['design', 'population', 'findings'].includes(c.key)));
    const by = Object.fromEntries(cells.map((c) => [c.key, c]));
    expect(by.design.status).toBe('done');
    expect(by.population.status).toBe('unverifiable');
    expect(by.population.value).toBeNull();
    expect(by.findings.status).toBe('not_reported');
  });

  it('missing fields stay "not stated" in the evidence map and are not counted as gaps', () => {
    const facts: GapFacts[] = [factsFromCells(1, new Map()), factsFromCells(2, new Map([['design', { value: 'cohort', quote: 'cohort', status: 'done' }]]))];
    const map = evidenceMap(facts);
    expect(map.design.find((c) => c.value === 'not stated')?.count).toBe(1);
    expect(map.dominance?.stated).toBe(1);
  });
});

describe('gap proposal and judgment guards', () => {
  const papers = [{ n: 1, id: 'a', title: 'A', year: 2023, text: 'Future research should examine long-term effects.', basis: 'abstract' as const }];
  const facts: GapFacts[] = [{ n: 1, design: 'not stated', population: 'not stated', setting: 'not stated', gap_quote: 'Future research should examine long-term effects.', quote_kind: 'future_research' }];

  it('without a model, falls back to literal author-stated leads only', async () => {
    const failing = async () => { throw new Error('not configured'); };
    const gaps = await proposeGaps(failing, 'AI in education', papers, facts, evidenceMap(facts));
    expect(gaps).toHaveLength(1);
    expect(gaps[0].type).toBe('stated by authors');
    expect(gaps[0].basis).toBe('Future research should examine long-term effects.');
  });

  it('a failed judgment is "not run", never "open"', async () => {
    const [check] = await judgeChecks(async () => 'not json', [{ type: 'method', statement: 's', sources: [1], basis: 'b', checks: ['q'] }], [[]]);
    expect(check).toBeNull();
  });

  it('an "addressed" verdict without verified quotes is downgraded', async () => {
    const found = [{ id: 'f1', title: 'Long-term study', year: 2024, url: '', text: 'We followed students for three years.' }];
    const complete = async () => JSON.stringify({ checks: [{ i: 0, verdict: 'addressed', found: [{ id: 'f1', quote: 'an invented quote' }] }] });
    const [check] = await judgeChecks(complete, [{ type: 'method', statement: 's', sources: [1], basis: 'b', checks: ['q'] }], [found]);
    expect(check?.verdict).toBe('partly_addressed');
  });
});

describe('screening and grading', () => {
  it('scores relevance from topic terms and never auto-includes papers without an abstract', () => {
    expect(lexicalRelevance(['generative', 'learning'], { title: 'Generative AI and learning', abstract: null })).toBeGreaterThan(0.5);
    const [d] = ruleScreen('generative AI learning', [], [{ id: '1', title: 'Generative AI and learning', abstract: null, is_retracted: false }]);
    expect(d.decision).toBe('pending');
  });
  it('grades qualitatively and never "strong" without a challenge', () => {
    expect(gradeFor({ supporting: 5, fullTextSupporting: 0, challenged: false, failedSearches: 0, addressing: 0 })).toBe('limited');
    expect(gradeFor({ supporting: 3, fullTextSupporting: 0, challenged: true, failedSearches: 0, addressing: 0 })).toBe('strong');
    expect(gradeFor({ supporting: 3, fullTextSupporting: 0, challenged: true, failedSearches: 1, addressing: 0 })).toBe('moderate');
    expect(gradeFor({ supporting: 0, fullTextSupporting: 0, challenged: true, failedSearches: 0, addressing: 0 })).toBe('very_limited');
  });
  it('parses JSON from fenced model output', () => {
    expect(parseJson<{ a: number }>('Sure:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
});

describe('rule-mode precision and provider failures', () => {
  it('ignores sentences that only announce limitations or directions', () => {
    const text = 'The paper concludes with suggestions for future research and policy making. Furthermore, the research addresses the limitations and challenges of applying generative AI.';
    const cells = ruleCells({ id: 'p', title: 't', text, basis: 'abstract' }, DEFAULT_COLUMNS.filter((c) => c.key === 'limitations' || c.key === 'future_work'));
    expect(cells.every((c) => c.status !== 'done')).toBe(true);
  });

  it('stops calling a service after a long rate limit and explains the fix', async () => {
    const { fetchSource, net, resetCircuitBreakers } = await import('@/lib/research/sources/http');
    resetCircuitBreakers();
    let calls = 0;
    const original = net.fetch;
    net.fetch = async () => { calls += 1; return new Response('{}', { status: 429, headers: { 'retry-after': '3600' } }); };
    try {
      await expect(fetchSource('https://example.test/a', { source: 'OpenAlex', cacheKey: false })).rejects.toThrow(/OPENALEX_API_KEY/);
      await expect(fetchSource('https://example.test/b', { source: 'OpenAlex', cacheKey: false })).rejects.toThrow(/rate limited until/);
      expect(calls).toBe(1);
    } finally {
      net.fetch = original;
      resetCircuitBreakers();
    }
  });
});
