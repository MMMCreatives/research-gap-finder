/**
 * Allowances and per-run ceilings. The Open Source Edition has one self-hosted plan: no prices and
 * no monthly caps on what it includes. Deep and comprehensive (full-text) runs, novelty checks,
 * monitoring and the assistant are hosted-edition features, so their allowance is 0.
 */
export const PRICING_PUBLIC = {
  purchasable: false,
  note: 'Self-hosted: no plans or payments.',
};

export type PlanId = 'free';
export type Depth = 'quick' | 'deep' | 'comprehensive';
export type MeteredAction =
  | Depth
  | 'validation'
  | 'novelty'
  | 'fulltext'
  | 'assistant'
  | 'monitor_run'
  | 'matrix_cell';

export type Plan = {
  id: PlanId;
  name: string;
  monthly: number;
  annualMonthly: number;
  annualBilled: number;
  available: boolean;
  later?: boolean;
  allowance: Record<Exclude<MeteredAction, 'monitor_run' | 'matrix_cell'>, number>;
  activeProjects: number | null;
  savedGaps: number | null;
  pdfStorageMb: number;
  monitoredGaps: number;
  concurrentJobs: number;
  matrixColumns: number;
  /** Shared monthly compute budget in internal credits. */
  credits: number;
  features: string[];
};

/** Large enough never to bind on one self-hosted instance. */
const UNLIMITED = 1_000_000;

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Self-hosted',
    monthly: 0,
    annualMonthly: 0,
    annualBilled: 0,
    available: true,
    allowance: {
      quick: UNLIMITED,
      deep: 0,
      comprehensive: 0,
      validation: UNLIMITED,
      novelty: 0,
      fulltext: 0,
      assistant: 0,
    },
    activeProjects: null,
    savedGaps: null,
    pdfStorageMb: Number((typeof process !== 'undefined' && process.env.PDF_STORAGE_MB) || 10240),
    monitoredGaps: 0,
    concurrentJobs: 2,
    matrixColumns: 15,
    credits: UNLIMITED,
    features: [
      'Gap discovery and validation (quick runs)',
      'Evidence matrix with verbatim quotes',
      'Gap checks against new searches',
      'Markdown, CSV, BibTeX and RIS exports',
    ],
  },
};

/** Internal relative credits per action. */
export const CREDITS: Record<MeteredAction, number> = {
  quick: 10,
  deep: 60,
  comprehensive: 200,
  validation: 15,
  novelty: 30,
  fulltext: 3,
  assistant: 1,
  monitor_run: 10,
  matrix_cell: 1,
};

export type RunCeilings = {
  screened: number;
  analyzed: number;
  queries: number;
  candidates: number;
  validationSearches: number;
  fullText: boolean;
  fullTextMax: number;
  citationExpansion: boolean;
};

const env = (name: string, fallback: number, max: number) => {
  const value = Number(typeof process !== 'undefined' ? process.env[name] : undefined);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), max) : fallback;
};

/** Per-run ceilings for the quick (abstract-level) run. Self-hosters can raise them. */
export function runCeilings(_depth: Depth, _plan: PlanId): RunCeilings {
  return {
    screened: env('RUN_MAX_SCREENED', 50, 500),
    analyzed: env('RUN_MAX_ANALYZED', 30, 150),
    queries: env('RUN_MAX_QUERIES', 5, 15),
    candidates: env('RUN_MAX_GAPS', 5, 15),
    validationSearches: 2,
    fullText: false,
    fullTextMax: 0,
    citationExpansion: false,
  };
}

/** Preliminary discovery from the home page: quick depth. */
export const ANON_LIMIT = { perDay: UNLIMITED, depth: 'quick' as Depth };

export const planOf = (_id?: string | null): Plan => PLANS.free;
