/**
 * Gap taxonomy, evidence conditions and lifecycle. `legacyTypeMap` maps the detector labels in
 * `GAP_TYPES` onto this taxonomy.
 */
export const GAP_TYPE_LABELS = {
  knowledge: 'Knowledge / conceptual',
  empirical: 'Empirical / data',
  methodological: 'Methodological',
  population: 'Population',
  geographical: 'Geographical',
  contextual: 'Contextual',
  theoretical: 'Theoretical',
  contradictory: 'Contradictory evidence',
  temporal: 'Temporal / outdated',
  practical: 'Practical / implementation',
  measurement: 'Measurement',
  replication: 'Replication',
  interdisciplinary: 'Interdisciplinary',
  longitudinal: 'Longitudinal',
  emerging: 'Emerging',
} as const;
export type GapType = keyof typeof GAP_TYPE_LABELS;
export const GAP_TYPES_ALL = Object.keys(GAP_TYPE_LABELS) as GapType[];

export const CONDITION_LABELS = {
  missing: 'Missing', insufficient: 'Insufficient', inconsistent: 'Inconsistent', weak: 'Weak', indirect: 'Indirect',
  outdated: 'Outdated', unconnected: 'Unconnected', unreplicated: 'Unreplicated', emerging: 'Emerging', unapplied: 'Unapplied',
} as const;
export type EvidenceCondition = keyof typeof CONDITION_LABELS;
export const CONDITIONS_ALL = Object.keys(CONDITION_LABELS) as EvidenceCondition[];

/** Origin is recorded separately from type. */
export const ORIGIN_LABELS = { author_stated: 'Author-stated', ai_inferred: 'AI-inferred from evidence', user: 'Your gap', merged: 'Merged' } as const;
export type GapOrigin = keyof typeof ORIGIN_LABELS;
/** An inferred gap described by rules alone (no model) must not be labelled as AI output. */
export const originLabel = (origin: string, describedBy: string) =>
  origin === 'ai_inferred' && describedBy === 'rules'
    ? 'Rule-detected from evidence'
    : (ORIGIN_LABELS[origin as GapOrigin] ?? origin);

/** Lifecycle. There is deliberately no "confirmed globally novel" status. */
export const STATUS_LABELS = {
  candidate: 'Candidate',
  provisional: 'Provisional',
  supported: 'Supported in searched corpus',
  partially_addressed: 'Partially addressed',
  addressed: 'Addressed / closed',
  rejected: 'Rejected',
} as const;
export type GapStatus = keyof typeof STATUS_LABELS;
export const OPEN_STATUSES: GapStatus[] = ['candidate', 'provisional', 'supported', 'partially_addressed'];
export const CLOSED_STATUSES: GapStatus[] = ['addressed', 'rejected'];

export const STATUS_HELP: Record<GapStatus, string> = {
  candidate: 'Proposed from the evidence; not yet challenged with independent searches.',
  provisional: 'Challenged, but the searches were limited, partly failed or could not be judged.',
  supported: 'Independent searches in the listed sources did not find work that addresses it. This is not proof that no such work exists.',
  partially_addressed: 'Related work covers part of the question. Narrow the gap to what remains.',
  addressed: 'Prior work found in the checks addresses this question.',
  rejected: 'Rejected by you or the engine, with the reason kept.',
};

/** Qualitative evidence grade (no uncalibrated probabilities). */
export const GRADE_LABELS = { strong: 'Strong', moderate: 'Moderate', limited: 'Limited', very_limited: 'Very limited' } as const;
export type EvidenceGrade = keyof typeof GRADE_LABELS;

export const RELATION_LABELS = { supporting: 'Supports the gap', related: 'Related', opposing: 'Counter-evidence', addressing: 'Addresses the gap' } as const;
export type EvidenceRelation = keyof typeof RELATION_LABELS;

export const legacyTypeMap: Record<string, GapType[]> = {
  'stated by authors': ['empirical'],
  'population or setting': ['population', 'contextual'],
  method: ['methodological'],
  'conflicting results': ['contradictory'],
  'outdated evidence': ['temporal'],
  geographical: ['geographical'],
  theoretical: ['theoretical'],
  measurement: ['measurement'],
  replication: ['replication'],
  longitudinal: ['longitudinal'],
  practical: ['practical'],
  interdisciplinary: ['interdisciplinary'],
  emerging: ['emerging'],
};

/** The evidence condition a candidate's own type implies, used when no model describes it. */
export const legacyConditionMap: Record<string, EvidenceCondition[]> = {
  'conflicting results': ['inconsistent'],
  'outdated evidence': ['outdated'],
  measurement: ['weak'],
  replication: ['unreplicated'],
  practical: ['unapplied'],
  interdisciplinary: ['unconnected'],
  emerging: ['emerging'],
};

/**
 * The qualitative grade for a gap from what backs it. Counts only reflect the searched corpus.
 * - strong: several independent supporting sources, a completed challenge with no addressing paper.
 * - moderate: at least two supporting sources and a challenge, or full-text support.
 * - limited: one supporting source, or not yet challenged.
 */
export function gradeFor(input: { supporting: number; fullTextSupporting: number; challenged: boolean; failedSearches: number; addressing: number }): EvidenceGrade {
  if (input.supporting === 0) return 'very_limited';
  if (input.addressing > 0) return 'limited';
  if (input.challenged && input.failedSearches === 0 && input.supporting >= 3) return 'strong';
  if ((input.challenged && input.supporting >= 2) || input.fullTextSupporting >= 1) return 'moderate';
  return 'limited';
}
