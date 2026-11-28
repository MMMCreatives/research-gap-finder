import { describe, expect, it } from 'vitest';
import { closeBrackets, parseJson } from '@/lib/research/ai';
import { bm25Scores, fuse, termCoverage } from '@/lib/research/relevance';
import { recoverEmptyQuery } from '@/lib/research/plan';
import { sortPapers } from '@/lib/research/sources';
import { emptyPaper, type FoundPaper } from '@/lib/research/sources/types';
import { openAlexToFound } from '@/lib/research/sources/providers';
import type { CompleteInput } from '@/lib/server/llm';

describe('JSON bracket repair', () => {
  it('closes a reply that stops a few brackets short', () => {
    expect(closeBrackets('{"a":[1,2')).toBe('{"a":[1,2]}');
    expect(parseJson<{ topics: unknown[] }>('{"topics":[{"x":1},{"y":"a]"}')).toEqual({ topics: [{ x: 1 }, { y: 'a]' }] });
    expect(parseJson('```json\n{"ok":true')).toEqual({ ok: true });
  });
  it('never adds content', () => {
    expect(closeBrackets('{"a":"unfinished')).toBe('{"a":"unfinished');
    expect(closeBrackets('{"a":1]')).toBe('{"a":1]');
    expect(parseJson('{"a":"unfinished')).toBeNull();
  });
});

describe('local relevance fusion', () => {
  const docs = [
    'Remote work and sleep duration among office employees',
    'Soil nitrogen in maize fields',
    'Telework, sleep quality and wellbeing',
  ];
  it('scores matching documents above unrelated ones', () => {
    const bm25 = bm25Scores('remote work sleep', docs);
    expect(bm25[0]).toBeGreaterThan(bm25[2]);
    expect(bm25[1]).toBe(0);
    expect(termCoverage('remote work sleep', docs[0])).toBe(1);
    const scored = fuse('remote work sleep', docs.map((text) => ({ text })));
    expect(scored[1].score).toBeLessThan(scored[2].score);
  });
  it('lets text relevance reorder provider results', () => {
    const paper = (id: string, title: string, score: number): FoundPaper => ({ ...emptyPaper(id, 'openalex'), title, abstract: title, score });
    const sorted = sortPapers(
      [paper('a', 'Soil nitrogen in maize fields', 0.55), paper('b', 'Remote work and sleep duration', 0.5)],
      'relevance',
      'remote work sleep',
    );
    expect(sorted[0].id).toBe('b');
  });
});

describe('empty-search recovery', () => {
  const answers = (...replies: string[]) => {
    const calls: CompleteInput[] = [];
    return { calls, complete: async (input: CompleteInput) => (calls.push(input), replies.shift() ?? '') };
  };
  const input = { topic: 'remote work sleep', facets: ['remote work', 'sleep'], inclusion: [] };
  it('accepts a recovery query only when the check passes', async () => {
    const ok = answers('{"query":"telework sleep","rationale":"common synonym"}', '{"core_concepts_preserved":true,"constraints_preserved":true}');
    expect(await recoverEmptyQuery(ok.complete, input, 'remote-work somnolence', [])).toEqual({ query: 'telework sleep', rationale: 'common synonym' });
    expect(ok.calls).toHaveLength(2);
    const rejected = answers('{"query":"sleep"}', '{"core_concepts_preserved":false,"constraints_preserved":true}');
    expect(await recoverEmptyQuery(rejected.complete, input, 'remote-work somnolence', [])).toBeNull();
  });
  it('rejects a repeat of a query already tried', async () => {
    const repeat = answers('{"query":"Telework Sleep"}');
    expect(await recoverEmptyQuery(repeat.complete, input, 'x', ['telework sleep'])).toBeNull();
    expect(repeat.calls).toHaveLength(1);
  });
});

describe('OpenAlex records', () => {
  const s = (id: string, relevance: number, cited_by: number, year: number) => ({ id, relevance, cited_by, year });
  it('reads OpenAlex keywords and references', () => {
    const found = openAlexToFound({
      id: 'https://openalex.org/W1',
      title: 'T',
      keywords: [{ display_name: 'Sleep' }, { display_name: 'sleep' }],
      referenced_works: ['https://openalex.org/W2'],
    });
    expect(found).toMatchObject({ openalex_id: 'W1', keywords: ['Sleep'], references: ['W2'] });
  });
});
