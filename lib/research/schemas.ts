import { DEFAULT_COLUMNS, GAP_SIGNAL_COLUMNS, type ColumnDef } from './extraction';
const fields = (items: [string, string, string][]): ColumnDef[] =>
  items.map(([key, label, instruction]) => ({
    key,
    label,
    instruction,
    builtin: true,
  }));
export const DISCIPLINE_SCHEMAS: Record<
  string,
  { label: string; columns: ColumnDef[] }
> = {
  universal: {
    label: 'Universal research',
    columns: fields([
      [
        'theory',
        'Theory / framework',
        'Named theoretical or conceptual framework.',
      ],
      ['hypotheses', 'Hypotheses', 'Explicit hypotheses tested.'],
      [
        'measurement',
        'Measurements',
        'Instruments and operational definitions.',
      ],
      [
        'duration',
        'Duration / follow-up',
        'Study duration or follow-up, exactly as reported.',
      ],
      [
        'datasets',
        'Datasets',
        'Named datasets and whether shared across studies.',
      ],
      [
        'quality',
        'Quality limitations',
        'Author-reported risks of bias or threats to validity.',
      ],
    ]),
  },
  medicine: {
    label: 'Medicine and nursing',
    columns: fields([
      ['intervention', 'Intervention', 'Intervention and dose.'],
      ['comparator', 'Comparator', 'Control or comparison treatment.'],
      ['followup', 'Follow-up', 'Follow-up duration.'],
      [
        'bias',
        'Risk of bias',
        'Reported bias limitations; do not assign an unsupported score.',
      ],
    ]),
  },
  computer_science: {
    label: 'Computer science',
    columns: fields([
      ['algorithm', 'Algorithm', 'Named model, algorithm or architecture.'],
      ['datasets', 'Datasets', 'Training and evaluation datasets.'],
      ['baselines', 'Baselines', 'Compared methods and baseline systems.'],
      ['benchmarks', 'Benchmarks', 'Reported metrics and benchmark results.'],
      ['ablations', 'Ablations', 'Ablation experiments.'],
      [
        'failure_cases',
        'Failure cases',
        'Reported failure modes and edge cases.',
      ],
    ]),
  },
  social_science: {
    label: 'Social science',
    columns: fields([
      ['constructs', 'Constructs', 'Measured theoretical constructs.'],
      ['theory', 'Theory', 'Named theory or framework.'],
      ['instruments', 'Instruments', 'Validated instruments or surveys used.'],
      ['sampling', 'Sampling strategy', 'Recruitment and sampling method.'],
    ]),
  },
  education: {
    label: 'Education',
    columns: fields([
      ['pedagogy', 'Pedagogy', 'Teaching or learning approach.'],
      ['level', 'Education level', 'Level and type of education setting.'],
      ['assessment', 'Assessment', 'Learning assessment methods.'],
    ]),
  },
  business: {
    label: 'Business and economics',
    columns: fields([
      ['industry', 'Industry', 'Sector and industry context.'],
      ['model', 'Economic model', 'Named analytical or economic model.'],
      ['market', 'Market', 'Market or institutional setting.'],
    ]),
  },
  engineering: {
    label: 'Engineering',
    columns: fields([
      ['materials', 'Materials', 'Materials and specifications.'],
      ['conditions', 'Conditions', 'Experimental operating conditions.'],
      [
        'performance',
        'Performance',
        'Performance metrics exactly as reported.',
      ],
    ]),
  },
};
export function schemaFor(discipline: string | null) {
  const d = (discipline ?? '').toLowerCase();
  return /medic|nurs|health|clinical/.test(d)
    ? 'medicine'
    : /comput|software|machine|artificial/.test(d)
      ? 'computer_science'
      : /educat/.test(d)
        ? 'education'
        : /engineer|material/.test(d)
          ? 'engineering'
          : /business|econom|manage/.test(d)
            ? 'business'
            : /social|psych|sociol/.test(d)
              ? 'social_science'
              : 'universal';
}
/** Default, gap-signal and discipline columns; the first definition of a key wins. */
export const completeSchema = (key: string): ColumnDef[] =>
  [
    ...DEFAULT_COLUMNS,
    ...GAP_SIGNAL_COLUMNS,
    ...(DISCIPLINE_SCHEMAS[key]?.columns ?? []),
  ].filter((c, i, all) => all.findIndex((x) => x.key === c.key) === i);
