import { describe, expect, it } from 'vitest';
import { rankQuestions } from '@/lib/research/rank';

const papers = [
  { id: 'p1', text: 'Sleep and remote work. Remote workers reported shorter sleep duration.' },
  { id: 'p2', text: 'Screen time in adolescents. Evening screen use predicted later sleep onset.' },
  { id: 'p3', text: 'Burnout among nurses. Night shifts were associated with burnout.' },
];

describe('ranked questions', () => {
  const gap = (id: string, significance: string, feasibility: string, grade: string, extra = {}) => ({
    id,
    title: id,
    assessment: {
      evidence: { grade },
      novelty: { rating: 'moderate' },
      significance: { rating: significance },
      feasibility: { rating: feasibility },
      questions: [`${id} question`],
      ...extra,
    },
  }) as never;

  it('orders by score and falls back to gap ratings', () => {
    const ranked = rankQuestions([
      gap('g1', 'low', 'low', 'limited'),
      gap('g2', 'high', 'moderate', 'strong'),
      gap('g3', 'low', 'low', 'limited', {
        questionRatings: [{ question: 'g3 question', impact: 'high', feasibility: 'high', reason: 'r' }],
      }),
    ]);
    expect(ranked.map((q) => q.gapId)).toEqual(['g3', 'g2', 'g1']);
    expect(ranked[0]).toMatchObject({ score: 13, ownRatings: true });
    expect(ranked[2]).toMatchObject({ score: 5, ownRatings: false });
  });

  it('can rank by feasibility first', () => {
    const ranked = rankQuestions(
      [gap('impactful', 'high', 'low', 'strong'), gap('doable', 'low', 'high', 'very_limited')],
      'feasibility',
    );
    expect(ranked[0].gapId).toBe('doable');
  });
});
