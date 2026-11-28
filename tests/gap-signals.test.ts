import { describe, expect, it } from 'vitest';
import { countriesIn, signalGaps, timingOf } from '@/lib/research/signals';
import { proposeGaps, evidenceMap, type GapFacts } from '@/lib/research/gapAnalysis';
import { factsFromCells, ruleCells, GAP_SIGNAL_COLUMNS } from '@/lib/research/extraction';
import { completeSchema } from '@/lib/research/schemas';
import { ruleDescribe } from '@/lib/research/detect';
import { GAP_TYPES_ALL, legacyTypeMap } from '@/lib/research/taxonomy';
import { GAP_TYPES } from '@/lib/research/gapAnalysis';
import { s2ToFound, openAlexToFound } from '@/lib/research/sources/providers';

const base = (n: number, over: Partial<GapFacts> = {}): GapFacts => ({
  n,
  design: 'not stated',
  population: 'not stated',
  setting: 'not stated',
  gap_quote: '',
  quote_kind: '',
  ...over,
});
const many = (count: number, over: (n: number) => Partial<GapFacts>) =>
  Array.from({ length: count }, (_v, i) => base(i + 1, over(i + 1)));
const typesOf = (facts: GapFacts[], now = 2026) => signalGaps('AI tutoring', facts, { now }).map((g) => g.type);

describe('countriesIn', () => {
  it('finds canonical country names and aliases', () => {
    expect(countriesIn('Data from Kenya and the United States of America')).toEqual(['Kenya', 'United States']);
    expect(countriesIn('Schools in England')).toEqual(['United Kingdom']);
    expect(countriesIn('a UK and US sample')).toEqual(['United Kingdom', 'United States']);
  });
  it('does not read the pronoun "us", Indiana or Latin America as countries', () => {
    expect(countriesIn('This helps us in Indiana')).toEqual([]);
    expect(countriesIn('Indian students')).toEqual([]);
  });
});

describe('signal detectors', () => {
  it('geographical: one country dominates', () => {
    const facts = many(5, (n) => ({ country: n <= 4 ? 'United States' : 'Kenya' }));
    const [gap] = signalGaps('AI tutoring', facts);
    expect(gap.type).toBe('geographical');
    expect(gap.statement).toContain('outside United States');
    expect(gap.basis).toBe('country: United States = 4 of 5 sampled papers that name a country');
    expect(gap.sources).toEqual([1, 2, 3, 4]);
  });

  it('geographical: all high-income countries, using the setting excerpt when no country cell exists', () => {
    const facts = many(4, (n) => ({ setting: ['schools in Japan', 'German universities in Germany', 'Canada', 'Australia'][n - 1] }));
    const gaps = signalGaps('AI tutoring', facts);
    expect(gaps.find((g) => g.type === 'geographical')?.statement).toContain('low- and middle-income');
  });

  it('geographical: a spread across income levels raises nothing', () => {
    const facts = many(4, (n) => ({ country: ['Kenya', 'Japan', 'India', 'Brazil'][n - 1] }));
    expect(typesOf(facts)).not.toContain('geographical');
  });

  it('theoretical: one framework dominates', () => {
    const facts = many(4, (n) => ({ theory: n <= 3 ? 'Self-determination theory (SDT)' : 'Cognitive load theory' }));
    const gap = signalGaps('AI tutoring', facts).find((g) => g.type === 'theoretical')!;
    expect(gap.sources).toEqual([1, 2, 3]);
  });

  it('theoretical: absence counts full texts only, never abstracts', () => {
    const abstracts = many(6, () => ({ theory: 'not stated', basis: 'abstract' }));
    expect(typesOf(abstracts)).not.toContain('theoretical');
    const fullTexts = many(5, () => ({ theory: 'not stated', basis: 'full_text' }));
    expect(signalGaps('AI tutoring', fullTexts).find((g) => g.type === 'theoretical')?.basis).toBe(
      'theory: 0 of 5 full-text sampled papers name a theoretical or conceptual framework',
    );
  });

  it('measurement: one instrument dominates', () => {
    const facts = many(4, (n) => ({ measurement: n <= 3 ? 'PHQ-9' : 'GAD-7' }));
    expect(signalGaps('AI tutoring', facts).find((g) => g.type === 'measurement')?.statement).toContain('PHQ-9');
  });

  it('measurement: self-report only', () => {
    const facts = many(4, (n) => ({ measurement: ['self-report questionnaire', 'Likert scale survey', 'semi-structured interviews', 'perceived usefulness scale'][n - 1] }));
    expect(signalGaps('AI tutoring', facts).find((g) => g.type === 'measurement')?.statement).toContain('objective');
    const mixed = many(4, (n) => ({ measurement: ['self-report questionnaire', 'exam grades', 'survey', 'interviews'][n - 1] }));
    expect(typesOf(mixed)).not.toContain('measurement');
  });

  it('replication: fires only when every checked paper was checked and none replicates', () => {
    expect(typesOf(many(5, () => ({ replication: 'not stated' })))).toContain('replication');
    expect(typesOf(many(5, (n) => ({ replication: n === 1 ? 'replicates Smith 2019' : 'not stated' })))).not.toContain('replication');
    // Not extracted is not absent.
    expect(typesOf(many(8, () => ({})))).not.toContain('replication');
  });

  it('longitudinal: mostly single time point designs', () => {
    const facts = many(5, (n) => ({ design: n === 5 ? 'cohort' : 'cross-sectional survey' }));
    const gap = signalGaps('AI tutoring', facts).find((g) => g.type === 'longitudinal')!;
    expect(gap.basis).toContain('4 of 5');
    expect(gap.sources).toEqual([1, 2, 3, 4]);
    const repeated = many(4, (n) => ({ design: n <= 2 ? 'cohort' : 'cross-sectional survey' }));
    expect(typesOf(repeated)).not.toContain('longitudinal');
  });

  it('timingOf reads follow-up wording and leaves unknown timing unknown', () => {
    expect(timingOf(base(1, { design: 'experiment', duration: '12-month follow-up' }))).toBe('repeated');
    expect(timingOf(base(1, { design: 'experiment', duration: 'data were collected once (cross-sectional)' }))).toBe('single');
    expect(timingOf(base(1, { design: 'experiment', duration: '6-week intervention' }))).toBe('not stated');
  });

  it('practical: few papers apply findings in practice', () => {
    expect(typesOf(many(6, () => ({ implementation: 'not stated' })))).toContain('practical');
    expect(typesOf(many(6, (n) => ({ implementation: n <= 2 ? 'deployed in 12 schools' : 'not stated' })))).not.toContain('practical');
  });

  it('interdisciplinary: one subject field dominates', () => {
    const facts = many(5, () => ({ fields: ['Computer Science'] }));
    expect(signalGaps('AI tutoring', facts).find((g) => g.type === 'interdisciplinary')?.statement).toContain('beyond Computer Science');
    const mixed = many(5, (n) => ({ fields: [n <= 3 ? 'Computer Science' : 'Psychology'] }));
    expect(typesOf(mixed)).not.toContain('interdisciplinary');
  });

  it('emerging: a large recent share, with dates in the basis', () => {
    const facts = many(6, (n) => ({ year: n <= 4 ? 2025 : 2015, preprint: n === 1 }));
    const gap = signalGaps('AI tutoring', facts, { now: 2026 }).find((g) => g.type === 'emerging')!;
    expect(gap.basis).toBe('dates: 4 of 6 sampled papers with a year were published 2024 to 2026, 1 of them preprints');
    expect(typesOf(many(6, (n) => ({ year: n <= 1 ? 2025 : 2010 })))).not.toContain('emerging');
  });

  it('small samples raise nothing, and each type appears at most once', () => {
    expect(signalGaps('AI tutoring', many(2, () => ({ country: 'Kenya', replication: 'not stated', design: 'cross-sectional survey' })))).toEqual([]);
    const all = many(8, () => ({
      country: 'Kenya', theory: 'TAM', measurement: 'survey', design: 'cross-sectional survey', replication: 'not stated',
      implementation: 'not stated', fields: ['Education'], year: 2025, basis: 'full_text',
    }));
    const types = typesOf(all);
    expect(new Set(types).size).toBe(types.length);
    expect(types.sort()).toEqual(['emerging', 'geographical', 'interdisciplinary', 'longitudinal', 'measurement', 'practical', 'replication', 'theoretical']);
  });

  it('candidates carry checks that avoid absence words', () => {
    const all = many(8, () => ({ country: 'Kenya', replication: 'not stated', implementation: 'not stated', design: 'cross-sectional survey' }));
    for (const gap of signalGaps('AI tutoring', all, { checks: 3 })) {
      expect(gap.checks).toHaveLength(3);
      for (const q of gap.checks) expect(q).not.toMatch(/\b(gap|lack|unstudied|limitation)\b/i);
    }
  });
});

describe('types and descriptions', () => {
  it('every candidate type maps onto the taxonomy, and all 15 types are reachable', () => {
    const reachable = new Set(['knowledge']);
    for (const t of GAP_TYPES) {
      expect(legacyTypeMap[t]?.length).toBeGreaterThan(0);
      for (const g of legacyTypeMap[t]) reachable.add(g);
    }
    expect([...reachable].sort()).toEqual([...GAP_TYPES_ALL].sort());
  });

  it('rule descriptions keep the detector type and its evidence condition', () => {
    const [gap] = signalGaps('AI tutoring', many(5, () => ({ replication: 'not stated' })));
    const described = ruleDescribe(gap, ['P-001']);
    expect(described.types).toEqual(['replication']);
    expect(described.conditions).toEqual(['unreplicated']);
    expect(described.origin).toBe('ai_inferred');
  });

  it('a count basis cannot be labeled with a quote-only type by the proposer', async () => {
    const facts = many(3, () => ({ design: 'cohort' }));
    const papers = facts.map((f) => ({ n: f.n, id: String(f.n), title: 't', year: 2024, text: 'A cohort study.', basis: 'abstract' as const }));
    const map = evidenceMap(facts);
    const basis = 'design: cohort = 3 of 3 sampled papers';
    const complete = async (req: { messages: { content: string }[] }) =>
      req.messages[0].content.startsWith('Audit')
        ? JSON.stringify({ reviews: [{ i: 0, supported: true }] })
        : JSON.stringify({ candidates: [
            { type: 'replication', statement: 'Replicated?', sources: [1], basis, checks: ['a', 'b'] },
            { type: 'method', statement: 'Other designs?', sources: [1], basis, checks: ['a', 'b'] },
          ] });
    const gaps = await proposeGaps(complete as never, 'AI tutoring', papers, facts, map);
    expect(gaps.map((g) => g.type)).toEqual(['method']);
  });
});

describe('extraction for the signals', () => {
  it('every project schema includes the signal columns once', () => {
    for (const key of ['universal', 'medicine', 'social_science', 'computer_science']) {
      const keys = completeSchema(key).map((c) => c.key);
      for (const c of GAP_SIGNAL_COLUMNS) expect(keys.filter((k) => k === c.key)).toHaveLength(1);
    }
  });

  it('facts separate "not checked" from "checked, not reported"', () => {
    const cells = new Map([
      ['replication', { value: null, quote: null, status: 'not_reported' }],
      ['followup', { value: '24 months', quote: '24 months', status: 'done' }],
      ['country', { value: null, quote: null, status: 'unverifiable' }],
    ]);
    const fact = factsFromCells(1, cells, { year: 2025, preprint: true, fields: ['Medicine'], basis: 'full_text' });
    expect(fact.replication).toBe('not stated');
    expect(fact.duration).toBe('24 months');
    expect(fact.country).toBeUndefined();
    expect(fact.implementation).toBeUndefined();
    expect(fact).toMatchObject({ year: 2025, preprint: true, fields: ['Medicine'], basis: 'full_text' });
  });

  it('rule extraction finds countries, replications and implementation literally', () => {
    const text = 'We recruited 200 students in Kenya. This study replicates the design of Smith (2019). The tool was deployed in 12 schools.';
    const cells = ruleCells({ id: 'p', title: 't', text, basis: 'abstract' }, GAP_SIGNAL_COLUMNS);
    const by = Object.fromEntries(cells.map((c) => [c.key, c]));
    expect(by.country.value).toBe('Kenya');
    expect(by.replication.status).toBe('done');
    expect(by.implementation.status).toBe('done');
    const none = ruleCells({ id: 'p', title: 't', text: 'A survey of teachers.', basis: 'abstract' }, GAP_SIGNAL_COLUMNS);
    expect(Object.fromEntries(none.map((c) => [c.key, c.status])).replication).toBe('not_reported');
  });
});

describe('subject fields from sources', () => {
  it('reads OpenAlex primary topic field and Semantic Scholar fields of study', () => {
    expect(openAlexToFound({ id: 'https://openalex.org/W1', title: 'x', primary_topic: { field: { display_name: 'Psychology' } } }).fields).toEqual(['Psychology']);
    expect(openAlexToFound({ id: 'https://openalex.org/W1', title: 'x' }).fields).toBeUndefined();
    expect(s2ToFound({ paperId: '1', title: 'x', s2FieldsOfStudy: [{ category: 'Medicine' }, { category: 'Medicine' }, { category: 'Biology' }] }).fields).toEqual(['Medicine', 'Biology']);
  });
});
