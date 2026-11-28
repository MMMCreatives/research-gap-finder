/**
 * Ranks research questions across gaps. The score is computed in code from the model's ratings
 * (per question when available, otherwise the gap's significance and feasibility) and the evidence
 * strength computed from stored evidence, so the order is reproducible and explainable.
 */
import type { EvidenceGrade } from './taxonomy';

export type Rating = 'high' | 'moderate' | 'low' | 'unclear';
export type QuestionRating = {
  question: string;
  impact: Rating;
  feasibility: Rating;
  reason: string;
};
type GapLike = {
  id: string;
  code?: string;
  title: string;
  assessment?: {
    evidence: { grade: EvidenceGrade };
    novelty: { rating: Rating };
    significance: { rating: Rating };
    feasibility: { rating: Rating };
    questions: string[];
    questionRatings?: QuestionRating[];
  } | null;
};
export type RankedQuestion = {
  question: string;
  gapId: string;
  gapCode?: string;
  gapTitle: string;
  impact: Rating;
  feasibility: Rating;
  evidence: EvidenceGrade;
  /** True when the ratings are the question's own, false when inherited from its gap. */
  ownRatings: boolean;
  reason: string;
  score: number;
};
export type RankBy = 'overall' | 'impact' | 'feasibility';

const LEVEL: Record<Rating, number> = { high: 3, moderate: 2, low: 1, unclear: 0 };
const GRADE: Record<EvidenceGrade, number> = { strong: 3, moderate: 2, limited: 1, very_limited: 0 };

/** Impact and feasibility weigh double; evidence strength is the third factor (0 to 15). */
export const scoreOf = (q: Pick<RankedQuestion, 'impact' | 'feasibility' | 'evidence'>) =>
  2 * LEVEL[q.impact] + 2 * LEVEL[q.feasibility] + GRADE[q.evidence];

export const RATINGS = Object.keys(LEVEL) as Rating[];
export const asRating = (value: unknown): Rating =>
  RATINGS.includes(value as Rating) ? (value as Rating) : 'unclear';

export function rankQuestions(gaps: GapLike[], by: RankBy = 'overall'): RankedQuestion[] {
  const rows: RankedQuestion[] = [];
  for (const g of gaps) {
    const a = g.assessment;
    if (!a) continue;
    for (const question of a.questions) {
      const own = a.questionRatings?.find((r) => r.question === question);
      const row = {
        question,
        gapId: g.id,
        gapCode: g.code,
        gapTitle: g.title,
        impact: own?.impact ?? a.significance.rating,
        feasibility: own?.feasibility ?? a.feasibility.rating,
        evidence: a.evidence.grade,
        ownRatings: !!own,
        reason: own?.reason ?? '',
      };
      rows.push({ ...row, score: scoreOf(row) });
    }
  }
  const key = (r: RankedQuestion) =>
    by === 'impact'
      ? [LEVEL[r.impact], LEVEL[r.feasibility], r.score]
      : by === 'feasibility'
        ? [LEVEL[r.feasibility], LEVEL[r.impact], r.score]
        : [r.score, LEVEL[r.impact], LEVEL[r.feasibility]];
  // Array sort is stable, so ties keep gap order and the model's question order.
  return rows.sort((x, y) => {
    const [a, b] = [key(x), key(y)];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return b[i] - a[i];
    return 0;
  });
}
