/**
 * Rule-based gap signals for the types that neither an author quote nor a design, population or
 * setting count can show on its own: geographical, theoretical, measurement, replication,
 * longitudinal, practical, interdisciplinary and emerging.
 *
 * Each signal is a tentative question resting on a count over this sample, never a claim about the
 * field. Statements are fixed templates, so no model can add findings; the describe step may only
 * reword them against the same basis, and the challenge step then searches for work that fills them.
 * At most one candidate is produced per type.
 */
import { normalizeGapText, type GapCandidate, type GapFacts } from './gapAnalysis';

/** Aliases to one country name. Short all-caps forms (US, UK, UAE, PRC) are matched separately. */
const COUNTRY_ALIASES: Record<string, string> = {
  'u.s.': 'United States',
  'u.s.a.': 'United States',
  'united states of america': 'United States',
  'u.k.': 'United Kingdom',
  britain: 'United Kingdom',
  'great britain': 'United Kingdom',
  england: 'United Kingdom',
  scotland: 'United Kingdom',
  wales: 'United Kingdom',
  'northern ireland': 'United Kingdom',
  "people's republic of china": 'China',
  'mainland china': 'China',
  'republic of korea': 'South Korea',
  korea: 'South Korea',
  holland: 'Netherlands',
  'the netherlands': 'Netherlands',
  'czechia': 'Czech Republic',
  'viet nam': 'Vietnam',
  'türkiye': 'Turkey',
  turkiye: 'Turkey',
};
const SHORT_ALIASES: Record<string, string> = {
  US: 'United States',
  USA: 'United States',
  UK: 'United Kingdom',
  UAE: 'United Arab Emirates',
  PRC: 'China',
};
export const COUNTRIES = [
  'United States', 'Canada', 'Mexico', 'Brazil', 'Argentina', 'Chile', 'Colombia', 'Peru', 'Ecuador',
  'United Kingdom', 'Ireland', 'France', 'Germany', 'Spain', 'Portugal', 'Italy', 'Netherlands', 'Belgium',
  'Switzerland', 'Austria', 'Sweden', 'Norway', 'Denmark', 'Finland', 'Iceland', 'Poland', 'Czech Republic',
  'Hungary', 'Romania', 'Greece', 'Turkey', 'Russia', 'Ukraine', 'Israel', 'Iran', 'Iraq', 'Jordan', 'Lebanon',
  'Saudi Arabia', 'United Arab Emirates', 'Qatar', 'Egypt', 'Morocco', 'Tunisia', 'Nigeria', 'Ghana', 'Kenya',
  'Uganda', 'Tanzania', 'Rwanda', 'Ethiopia', 'South Africa', 'Zimbabwe', 'Zambia', 'Malawi', 'Cameroon',
  'India', 'Pakistan', 'Bangladesh', 'Nepal', 'Sri Lanka', 'China', 'Hong Kong', 'Taiwan', 'Japan',
  'South Korea', 'Singapore', 'Malaysia', 'Indonesia', 'Thailand', 'Vietnam', 'Philippines', 'Australia',
  'New Zealand',
] as const;
/** World Bank high-income economies among the listed countries. */
const HIGH_INCOME = new Set<string>([
  'United States', 'Canada', 'Chile', 'United Kingdom', 'Ireland', 'France', 'Germany', 'Spain', 'Portugal',
  'Italy', 'Netherlands', 'Belgium', 'Switzerland', 'Austria', 'Sweden', 'Norway', 'Denmark', 'Finland',
  'Iceland', 'Poland', 'Czech Republic', 'Hungary', 'Romania', 'Greece', 'Israel', 'Saudi Arabia',
  'United Arab Emirates', 'Qatar', 'Hong Kong', 'Taiwan', 'Japan', 'South Korea', 'Singapore', 'Australia',
  'New Zealand',
]);
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const COUNTRY_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}])(${[...COUNTRIES, ...Object.keys(COUNTRY_ALIASES)]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join('|')})(?![\\p{L}\\p{N}])`,
  'giu',
);

/** Country names in a text, canonical and deduplicated, in order of first mention. */
export function countriesIn(value: string): string[] {
  const found: { at: number; name: string }[] = [];
  for (const match of value.matchAll(COUNTRY_PATTERN)) {
    const raw = match[1].toLowerCase();
    const name = COUNTRY_ALIASES[raw] ?? COUNTRIES.find((c) => c.toLowerCase() === raw);
    if (name) found.push({ at: match.index ?? 0, name });
  }
  // "US" and "UK" count only as capitals, so the pronoun "us" never reads as a country.
  for (const match of value.matchAll(/\b(US|USA|UK|UAE|PRC)\b/g))
    found.push({ at: match.index ?? 0, name: SHORT_ALIASES[match[1]] });
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.name))];
}

const SELF_REPORT =
  /self[- ]?report|questionnaire|survey|\bscales?\b|inventory|likert|interview|self[- ]?rated|perceived|focus group/i;
const OBJECTIVE =
  /record|registry|register|sensor|acceleromet|biomarker|blood|saliva|imaging|\bmri\b|\beeg\b|test scores?|\bexams?\b|grades|observ|administrative|log(?:ged)? data|clickstream|wearable|clinical (?:assessment|examination)|performance (?:test|task)|measured (?:height|weight)|objective/i;
const REPEATED =
  /longitudinal|follow[- ]?up|followed|\bwaves?\b|panel|repeated|time points|\b\d+\s*(?:years?|months?)\b|over (?:one|two|three|four|five|six|several|\d+) (?:years?|months?)/i;
const SINGLE = /cross[- ]sectional|single time[- ]?point|one time[- ]?point|one[- ]off|snapshot/i;

const stated = (value: string | undefined): value is string =>
  Boolean(value && value.trim() && value !== 'not stated');
const checked = (value: string | undefined) => value !== undefined;
/** Grouping key: case, punctuation and bracketed abbreviations do not split a value. */
const keyOf = (value: string) =>
  normalizeGapText(value)
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const share = (part: number, whole: number) => (whole ? part / whole : 0);
const short = (value: string, max = 80) => {
  const clean = normalizeGapText(value);
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

/** Repeated, single or unknown measurement timing, from the design and reported duration only. */
export function timingOf(fact: GapFacts): 'repeated' | 'single' | 'not stated' {
  if (fact.design === 'cohort' || (stated(fact.duration) && REPEATED.test(fact.duration)))
    return 'repeated';
  if (
    fact.design === 'cross-sectional survey' ||
    fact.design === 'case-control' ||
    (stated(fact.duration) && SINGLE.test(fact.duration))
  )
    return 'single';
  return 'not stated';
}

/** Countries a paper names in its country field, else in its setting excerpt. */
const placesOf = (fact: GapFacts) => {
  const fromCountry = stated(fact.country) ? countriesIn(fact.country) : [];
  return fromCountry.length ? fromCountry : stated(fact.setting) ? countriesIn(fact.setting) : [];
};

/** The most common value (a paper may hold several) and the papers behind it. */
function leader(facts: GapFacts[], valuesOf: (fact: GapFacts) => string[]) {
  const cells = new Map<string, { value: string; papers: number[] }>();
  for (const fact of facts)
    for (const value of new Set(valuesOf(fact).filter(Boolean))) {
      const cell = cells.get(keyOf(value)) ?? { value: normalizeGapText(value), papers: [] };
      if (!cell.papers.includes(fact.n)) cell.papers.push(fact.n);
      cells.set(keyOf(value), cell);
    }
  return (
    [...cells.values()].sort(
      (a, b) => b.papers.length - a.papers.length || a.value.localeCompare(b.value),
    )[0] ?? null
  );
}

export type SignalOptions = {
  /** Current year for the emerging-work signal (defaults to this year). */
  now?: number;
  /** Search checks per candidate (default 2, at most 3). */
  checks?: number;
  /** Papers with the relevant field reported before a signal fires (default 4, at least 3). */
  minPapers?: number;
};

export function signalGaps(
  topic: string,
  facts: GapFacts[],
  options: SignalOptions = {},
): GapCandidate[] {
  const unique = [...new Map(facts.map((fact) => [fact.n, fact])).values()];
  const min = Math.max(3, options.minPapers ?? 4);
  const checkCount = Math.min(3, Math.max(2, options.checks ?? 2));
  const now = options.now ?? new Date().getFullYear();
  const t = short(topic, 120);
  const out: GapCandidate[] = [];
  const add = (
    type: GapCandidate['type'],
    statement: string,
    basis: string,
    sources: number[],
    checks: string[],
  ) => {
    const papers = [...new Set(sources)].slice(0, 12);
    if (!papers.length) return;
    out.push({
      type,
      statement,
      basis,
      sources: papers,
      checks: checks.slice(0, checkCount).map((q) => q.slice(0, 300)),
    });
  };

  // Geographical: one country dominates, or every located study is in a high-income country.
  const located = unique.filter((f) => placesOf(f).length);
  if (located.length >= min) {
    const lead = leader(located, placesOf)!;
    const countries = [...new Set(located.flatMap(placesOf))];
    if (share(lead.papers.length, located.length) >= 0.6)
      add(
        'geographical',
        `Do findings on ${t} hold outside ${lead.value}?`,
        `country: ${lead.value} = ${lead.papers.length} of ${located.length} sampled papers that name a country`,
        lead.papers,
        [`${t} outside ${lead.value}`, `${t} cross-country comparison`, `${t} low and middle income countries`],
      );
    else if (countries.every((c) => HIGH_INCOME.has(c)))
      add(
        'geographical',
        `Do findings on ${t} hold in low- and middle-income countries?`,
        `country: all ${located.length} sampled papers that name a country are in high-income countries (${countries.slice(0, 6).join(', ')})`,
        located.map((f) => f.n),
        [`${t} low and middle income countries`, `${t} Africa Asia Latin America`, `${t} developing countries`],
      );
  }

  // Theoretical: one framework dominates, or full-text papers rarely name one. Abstracts often
  // omit theory, so the absence signal counts full texts only.
  const theorised = unique.filter((f) => stated(f.theory));
  const theory = leader(theorised, (f) => [f.theory!]);
  const fullText = unique.filter((f) => f.basis === 'full_text' && checked(f.theory));
  const named = fullText.filter((f) => stated(f.theory));
  if (theory && theory.papers.length >= 3 && share(theory.papers.length, theorised.length) >= 0.6)
    add(
      'theoretical',
      `Would a framework other than ${short(theory.value, 60)} explain ${t} differently?`,
      `theory: ${short(theory.value)} = ${theory.papers.length} of ${theorised.length} sampled papers that name a framework`,
      theory.papers,
      [`${t} alternative theoretical framework`, `${t} theory comparison`, `${t} conceptual model`],
    );
  else if (fullText.length >= min && share(named.length, fullText.length) <= 0.2)
    add(
      'theoretical',
      `Which theory best explains ${t}?`,
      `theory: ${named.length} of ${fullText.length} full-text sampled papers name a theoretical or conceptual framework`,
      fullText.filter((f) => !stated(f.theory)).map((f) => f.n),
      [`${t} theoretical framework`, `${t} conceptual model`, `${t} theory`],
    );

  // Measurement: one instrument dominates, or outcomes rest on self-report only.
  const measured = unique.filter((f) => stated(f.measurement));
  if (measured.length >= min) {
    const instrument = leader(measured, (f) => [f.measurement!])!;
    const objective = measured.filter((f) => OBJECTIVE.test(f.measurement!));
    const selfReport = measured.filter(
      (f) => SELF_REPORT.test(f.measurement!) && !OBJECTIVE.test(f.measurement!),
    );
    if (instrument.papers.length >= 3 && share(instrument.papers.length, measured.length) >= 0.6)
      add(
        'measurement',
        `Do results on ${t} depend on measuring with ${short(instrument.value, 60)}?`,
        `measurement: ${short(instrument.value)} = ${instrument.papers.length} of ${measured.length} sampled papers that report a measure`,
        instrument.papers,
        [`${t} measurement validation`, `${t} alternative measure`, `${t} objective measure`],
      );
    else if (!objective.length && share(selfReport.length, measured.length) >= 0.75)
      add(
        'measurement',
        `Would objective or behavioral measures confirm what self-report shows about ${t}?`,
        `measurement: ${selfReport.length} of ${measured.length} sampled papers that report a measure use self-report only; none report an objective measure`,
        selfReport.map((f) => f.n),
        [`${t} objective measure`, `${t} behavioral data`, `${t} validated instrument`],
      );
  }

  // Replication: no sampled paper describes itself as a replication.
  const replicationChecked = unique.filter((f) => checked(f.replication));
  if (
    replicationChecked.length >= Math.max(5, min) &&
    !replicationChecked.some((f) => stated(f.replication))
  )
    add(
      'replication',
      `Have the main findings on ${t} been independently replicated?`,
      `replication: 0 of ${replicationChecked.length} sampled papers describe themselves as a replication`,
      replicationChecked.map((f) => f.n),
      [`${t} replication study`, `${t} reproducibility`, `${t} replicated findings`],
    );

  // Longitudinal: most studies with a known timing measured once.
  const timed = unique.filter((f) => timingOf(f) !== 'not stated');
  const repeated = timed.filter((f) => timingOf(f) === 'repeated');
  if (timed.length >= min && share(repeated.length, timed.length) <= 0.25)
    add(
      'longitudinal',
      `How does ${t} change over time?`,
      `timing: ${timed.length - repeated.length} of ${timed.length} sampled papers with a stated design or duration measured at a single time point; ${repeated.length} followed participants over time`,
      timed.filter((f) => timingOf(f) === 'single').map((f) => f.n),
      [`${t} longitudinal study`, `${t} follow-up cohort`, `${t} panel data`],
    );

  // Practical: few studies report applying or testing the findings in practice.
  const practiceChecked = unique.filter((f) => checked(f.implementation));
  const applied = practiceChecked.filter((f) => stated(f.implementation));
  if (
    practiceChecked.length >= Math.max(5, min) &&
    share(applied.length, practiceChecked.length) <= 0.15
  )
    add(
      'practical',
      `How do findings on ${t} work when applied in real-world practice?`,
      `practice: ${applied.length} of ${practiceChecked.length} sampled papers report applying or testing the findings in practice`,
      practiceChecked.filter((f) => !stated(f.implementation)).map((f) => f.n),
      [`${t} implementation study`, `${t} real-world practice`, `${t} field trial`],
    );

  // Interdisciplinary: nearly all papers sit in one source subject field.
  const fielded = unique.filter((f) => f.fields?.length);
  if (fielded.length >= Math.max(5, min)) {
    const field = leader(fielded, (f) => [f.fields![0]])!;
    if (share(field.papers.length, fielded.length) >= 0.8)
      add(
        'interdisciplinary',
        `What could methods or theory from fields beyond ${field.value} add to ${t}?`,
        `field: ${field.value} = ${field.papers.length} of ${fielded.length} sampled papers with a source subject field`,
        field.papers,
        [`${t} interdisciplinary`, `${t} cross-disciplinary approach`, `${t} multidisciplinary`],
      );
  }

  // Emerging: a large recent share, with explicit dates. Growth alone is a lead, not a gap.
  const dated = unique.filter(
    (f) => typeof f.year === 'number' && f.year >= 1900 && f.year <= now + 1,
  );
  const recent = dated.filter((f) => (f.year as number) >= now - 2);
  const preprints = recent.filter((f) => f.preprint);
  if (
    dated.length >= Math.max(5, min) &&
    recent.length >= 3 &&
    (share(recent.length, dated.length) >= 0.5 || preprints.length >= 2)
  )
    add(
      'emerging',
      `Which questions does recent work on ${t} leave open?`,
      `dates: ${recent.length} of ${dated.length} sampled papers with a year were published ${now - 2} to ${now}${preprints.length ? `, ${preprints.length} of them preprints` : ''}`,
      recent.map((f) => f.n),
      [`${t} ${now}`, `${t} recent advances`, `${t} preprint`],
    );

  return out;
}
