/**
 * Reports are derived from immutable snapshots of the project (scope, exact queries, counts, gaps
 * with evidence and validation, rejected candidates, bibliography). Exports: Markdown, CSV (matrix
 * and gaps), BibTeX and RIS. Exploratory runs are never labelled a systematic review.
 */
import 'server-only';
import { STUDY_TYPE_LABELS } from '@/lib/research/sources/types';
import {
  GAP_TYPE_LABELS,
  GRADE_LABELS,
  ORIGIN_LABELS,
  RELATION_LABELS,
  STATUS_LABELS,
} from '@/lib/research/taxonomy';
import { rankQuestions } from '@/lib/research/rank';
import { db, json, newId, now } from './db';
import { cellsFor, listColumns } from './matrix';
import { listEvidence, listGaps, listValidations, getGap } from './gaps';
import { allPapers, listSearches, type Paper } from './papers';
import { getProjectRaw } from './projects';

export const REPORT_KINDS = {
  gaps: 'Research gap report',
  validation: 'Validation report',
  landscape: 'Evidence landscape',
  novelty: 'Novelty assessment',
  opportunity: 'Opportunity report',
  matrix: 'Evidence matrix',
  proposal: 'Proposal outline',
  audit: 'Search and screening audit',
} as const;
export type ReportKind = keyof typeof REPORT_KINDS;

export async function buildSnapshot(projectId: string, gapIds?: string[]) {
  const project = (await getProjectRaw(projectId))!;
  const papers = await allPapers(projectId);
  const gaps = (await listGaps(projectId, { view: 'all_including_closed' })).filter(
    (g) => !gapIds?.length || gapIds.includes(g.id),
  );
  return {
    takenAt: now(),
    project: {
      id: project.id,
      title: project.title,
      topic: project.topic,
      mode: project.mode,
      depth: project.depth,
      discipline: project.discipline,
      level: project.level,
      scope: project.scope,
    },
    searches: await listSearches(projectId),
    columns: await listColumns(projectId),
    cells: await cellsFor(projectId),
    claims: (
      await db.find<{
        statement: string;
        quote: string;
        paper_id: string;
        review: string;
      }>('claims', { project_id: projectId }, { select: ['statement', 'quote', 'paper_id', 'review'] })
    ).map(({ statement, quote, paper_id, review }) => ({ statement, quote, paper_id, review })),
    registries: (
      await db.find<{
        source: string;
        title: string;
        url: string;
        status: string;
        retrieved_at: string;
      }>('registry_records', { project_id: projectId }, { select: ['source', 'title', 'url', 'status', 'retrieved_at'] })
    ).map(({ source, title, url, status, retrieved_at }) => ({ source, title, url, status, retrieved_at })),
    counts: {
      found: papers.length,
      included: papers.filter((p) => p.screening === 'included').length,
      excluded: papers.filter((p) => p.screening === 'excluded').length,
      pending: papers.filter((p) => p.screening === 'pending').length,
      fullText: papers.filter((p) => p.fulltext_status === 'read').length,
    },
    papers: papers.map((p) => ({
      id: p.id,
      ref: p.ref,
      title: p.title,
      authors: p.authors,
      year: p.year,
      venue: p.venue,
      doi: p.doi,
      url: p.url,
      screening: p.screening,
      screen_reason: p.screen_reason,
      fulltext: p.fulltext_status,
      study_type: p.study_type,
    })),
    gaps: await Promise.all(
      gaps.map(async (g) => ({
        ...g,
        evidence: (await listEvidence(g.id)).map(({ paper, ...e }) => ({
          ...e,
          ref: paper?.ref,
          title: paper?.title,
        })),
        validations: await listValidations(g.id),
      })),
    ),
  };
}

type Snapshot = Awaited<ReturnType<typeof buildSnapshot>>;
const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\n+/g, ' ');

export function snapshotMarkdown(snapshot: Snapshot, kind: ReportKind): string {
  const { project, counts } = snapshot;
  const date = snapshot.takenAt.slice(0, 10);
  const out: string[] = [
    `# ${REPORT_KINDS[kind]}: ${project.title}`,
    '',
    `Snapshot taken ${date}. Topic: ${project.topic}. Depth: ${project.depth}. This is an exploratory, AI-assisted evidence scan, not a systematic review.`,
    '',
  ];
  out.push(
    '## Scope',
    '',
    `- Facets: ${project.scope.facets.join(', ') || 'not set'}`,
    `- Inclusion: ${project.scope.inclusion.join('; ') || 'not set'}`,
    `- Exclusion: ${project.scope.exclusion.join('; ') || 'not set'}`,
    `- Years: ${project.scope.fromYear ?? 'any'} to ${project.scope.toYear ?? 'any'}`,
    '',
  );
  out.push(
    '## Searches',
    '',
    '| Date | Purpose | Query | Source | Results | New | Status |',
    '| --- | --- | --- | --- | ---: | ---: | --- |',
    ...snapshot.searches.map(
      (s) =>
        `| ${s.created_at.slice(0, 10)} | ${s.purpose} | ${esc(s.query)} | ${esc(s.provider)} | ${s.found} | ${s.new_papers} | ${s.status === 'ok' ? 'Completed' : `Failed: ${esc(s.error)}`} |`,
    ),
    '',
  );
  out.push(
    '## Counts',
    '',
    `${counts.found} unique records after deduplication; ${counts.included} included, ${counts.excluded} excluded, ${counts.pending} not screened. ${counts.fullText} read in full text; the rest abstract-only. Counts describe this project's searches, not the whole literature.`,
    '',
  );
  const gaps = kind === 'audit' ? [] : snapshot.gaps;
  const open = gaps.filter(
    (g) => !['addressed', 'rejected'].includes(g.status) && !g.merged_into,
  );
  const closed = gaps.filter(
    (g) => ['addressed', 'rejected'].includes(g.status) || g.merged_into,
  );
  const gapBlock = (g: Snapshot['gaps'][number]) => {
    const lines = [
      `### ${g.code}: ${g.title}`,
      '',
      `**Status:** ${STATUS_LABELS[g.status]}${g.status_reason ? ` (${g.status_reason})` : ''}. **Evidence grade:** ${g.grade ? GRADE_LABELS[g.grade] : 'not graded'}. **Origin:** ${ORIGIN_LABELS[g.origin]}. **Types:** ${g.types.map((t) => GAP_TYPE_LABELS[t]).join(', ')}.`,
      '',
      g.statement,
      '',
    ];
    if (g.known) lines.push(`**What is known:** ${g.known}`, '');
    if (g.unresolved)
      lines.push(`**What remains unresolved:** ${g.unresolved}`, '');
    if (g.why_matters) lines.push(`**Why it matters:** ${g.why_matters}`, '');
    if (g.boundaries)
      lines.push(`**Evidence boundaries:** ${g.boundaries}`, '');
    if (g.evidence.length) {
      lines.push('**Evidence:**', '');
      for (const e of g.evidence)
        lines.push(
          `- ${RELATION_LABELS[e.relation]}: ${e.ref} ${esc(e.title)}${e.quote ? `: "${esc(e.quote)}" (${e.basis}${e.section ? `, ${e.section}` : ''})` : ''}`,
        );
      lines.push('');
    }
    if (kind !== 'gaps' || g.validations.length) {
      for (const v of g.validations)
        lines.push(
          `**Validation round ${v.round}** (${v.created_at.slice(0, 10)}): ${v.verdict ?? 'n/a'}; ${v.results} results, ${v.failed} failed provider searches. ${v.reasoning ?? ''} Stopping reason: ${v.stopping_reason ?? 'n/a'}.`,
          '',
        );
    }
    if (['opportunity', 'proposal', 'novelty'].includes(kind) && g.assessment) {
      const a = g.assessment;
      lines.push(
        `**Novelty:** ${a.novelty.rating}. ${a.novelty.explanation}`,
        '',
        `**Significance:** ${a.significance.rating}. ${a.significance.explanation}`,
        '',
        `**Feasibility:** ${a.feasibility.rating}. ${a.feasibility.explanation} Assumptions: ${a.feasibility.assumptions.join('; ')}`,
        '',
        '**Questions:**',
        '',
        ...a.questions.map((q) => `- ${q}`),
        '',
        '**Designs:**',
        '',
        ...a.designs.map((d) => `- ${d.name}: ${d.description}`),
        '',
      );
    }
    return lines.join('\n');
  };
  if (['opportunity', 'proposal'].includes(kind)) {
    const ranked = rankQuestions(open);
    if (ranked.length)
      out.push(
        '## Ranked research questions',
        '',
        'Score out of 15: impact ×2 + feasibility ×2 (high 3, moderate 2, low 1, unclear 0) + evidence strength (strong 3 to very limited 0). Impact and feasibility are AI judgments with stated reasons; evidence strength is computed from stored evidence. Check the ratings before choosing a question.',
        '',
        ...ranked.flatMap((q, i) => [
          `${i + 1}. **${q.question}**`,
          `   Impact ${q.impact} · Feasibility ${q.feasibility} · Evidence ${GRADE_LABELS[q.evidence].toLowerCase()} · ${q.score}/15. From ${q.gapCode ? `${q.gapCode}: ` : ''}${q.gapTitle}.${q.reason ? ` ${q.reason}` : ''}${q.ownRatings ? '' : " Ratings are the gap's significance and feasibility."}`,
        ]),
        '',
      );
  }
  if (gaps.length) {
    out.push(
      '## Gaps',
      '',
      ...(open.length ? open.map(gapBlock) : ['No open gap candidates.', '']),
    );
    if (closed.length)
      out.push(
        '## Closed, rejected and merged candidates',
        '',
        ...closed.map(gapBlock),
      );
  }
  if (kind === 'landscape') {
    const years = new Map<string, number>(),
      designs = new Map<string, number>();
    for (const paper of snapshot.papers.filter(
      (p) => p.screening === 'included',
    )) {
      const year = String(paper.year ?? 'Unknown');
      years.set(year, (years.get(year) ?? 0) + 1);
      const design = paper.study_type ?? 'Unknown';
      designs.set(design, (designs.get(design) ?? 0) + 1);
    }
    out.push(
      '## Publication trends',
      '',
      '| Year | Included studies |',
      '| --- | ---: |',
      ...[...years].sort().map(([year, n]) => `| ${year} | ${n} |`),
      '',
      '## Methods',
      '',
      '| Study type | Included studies |',
      '| --- | ---: |',
      ...[...designs].map(([design, n]) => `| ${design} | ${n} |`),
      '',
      'Counts describe this corpus. Missing study types and publication years remain unknown.',
    );
  }
  if (kind === 'matrix') {
    out.push(
      '## Extracted evidence',
      '',
      '| Paper | Field | Value | Exact passage | Basis |',
      '| --- | --- | --- | --- | --- |',
      ...snapshot.cells.map(
        (c) =>
          `| ${snapshot.papers.find((p) => p.id === c.paper_id)?.ref ?? c.paper_id} | ${esc(snapshot.columns.find((col) => col.key === c.column_key)?.label ?? c.column_key)} | ${esc(c.value ?? c.status)} | ${esc(c.quote)} | ${c.basis} |`,
      ),
    );
  }
  if (kind === 'novelty')
    out.push(
      '## Novelty boundary',
      '',
      'This check compares the proposed study with the retrieved literature and registered work below. Search non-detection does not establish global novelty. Read addressing studies and pending registrations before making a novelty claim.',
    );
  if (kind === 'proposal')
    for (const g of open) {
      out.push(
        `## Proposal outline for ${g.code}`,
        '',
        `### Problem statement`,
        g.unresolved ?? g.statement,
        '',
        '### Significance',
        g.why_matters ?? 'Not assessed.',
        '',
      );
      const a = g.assessment;
      if (a)
        out.push(
          '### Aims and questions',
          '',
          ...a.aims.map((t) => `- ${t}`),
          ...a.questions.map((t) => `- ${t}`),
          '',
          '### Hypotheses and frameworks',
          '',
          ...a.hypotheses.map((t) => `- ${t}`),
          ...a.frameworks.map((t) => `- ${t}`),
          '',
          '### Study designs',
          '',
          ...a.designs.map(
            (d) =>
              `- ${d.name}: ${d.description}\n  Data: ${d.data}. Resources: ${d.resources}. Ethics: ${d.ethics}.`,
          ),
          '',
          '### Expected contributions',
          '',
          ...a.contributions.map((t) => `- ${t}`),
          '',
          'This is a planning outline requiring supervisor and ethics review.',
        );
      else
        out.push(
          'Develop this opportunity before generating substantive aims, hypotheses and study designs.',
        );
    }
  if (snapshot.registries.length)
    out.push(
      '## Registered and ongoing work',
      '',
      'Registered work is not completed evidence.',
      '',
      ...snapshot.registries.map(
        (r) =>
          `- ${r.source}: [${esc(r.title)}](${r.url}) · ${r.status} · checked ${r.retrieved_at.slice(0, 10)}`,
      ),
    );
  out.push(
    '## Limitations',
    '',
    'Retrieval used public scholarly indexes (OpenAlex, Semantic Scholar and others listed above) and legal open-access full text only. Not finding work in these searches is not proof that it does not exist. AI-extracted fields and judgments were verified against exact quotes where shown; read the sources before relying on them.',
    '',
  );
  out.push(
    '## Bibliography',
    '',
    ...snapshot.papers
      .filter(
        (p) =>
          p.screening === 'included' ||
          gaps.some((g) => g.evidence.some((e) => e.paper_id === p.id)),
      )
      .map((p) => `- ${p.ref}. ${citation(p)}`),
  );
  return out.join('\n');
}

const authorList = (authors: { name: string }[]) =>
  authors.length ? authors.map((a) => a.name).join(', ') : 'Unknown author';
const citation = (p: {
  authors: { name: string }[];
  year: number | null;
  title: string;
  venue: string | null;
  doi: string | null;
  url: string | null;
}) =>
  `${authorList(p.authors)} (${p.year ?? 'n.d.'}). ${p.title}.${p.venue ? ` ${p.venue}.` : ''}${p.doi ? ` https://doi.org/${p.doi}` : p.url ? ` ${p.url}` : ''}`;

/** A very large snapshot is not stored (the Markdown is). */
const MAX_SNAPSHOT = 600_000;

export async function createReport(
  projectId: string,
  kind: ReportKind,
  gapIds?: string[],
) {
  const snapshot = await buildSnapshot(projectId, gapIds);
  const markdown = snapshotMarkdown(snapshot, kind);
  const id = newId();
  const snapshotJson = JSON.stringify(snapshot);
  await db.set('reports', id, {
    project_id: projectId,
    kind,
    title: `${REPORT_KINDS[kind]} · ${snapshot.takenAt.slice(0, 10)}`,
    snapshot_json: snapshotJson.length <= MAX_SNAPSHOT ? snapshotJson : null,
    markdown,
    created_at: now(),
  });
  return { id, kind, markdown };
}

export async function listReports(projectId: string) {
  return (
    await db.find<{ id: string; kind: string; title: string; created_at: string }>(
      'reports',
      { project_id: projectId },
      { select: ['kind', 'title', 'created_at'], orderBy: [['created_at', 'desc']] },
    )
  ).map(({ id, kind, title, created_at }) => ({ id, kind, title, created_at }));
}
export async function getReport(projectId: string, id: string) {
  const row = await db.get<{
    id: string;
    project_id: string;
    kind: string;
    title: string;
    markdown: string;
    snapshot_json: string;
    created_at: string;
  }>('reports', id);
  return row && row.project_id === projectId ? { ...row, snapshot: json(row.snapshot_json, null) } : null;
}

const csvCell = (value: unknown) => {
  const text = String(value ?? '');
  // Neutralise spreadsheet formulas in exported text.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const csv = (rows: unknown[][]) =>
  rows.map((r) => r.map(csvCell).join(',')).join('\n');

export async function matrixCsv(projectId: string) {
  const columns = await listColumns(projectId);
  const papers = await allPapers(projectId, 'included');
  const cells = await cellsFor(
    projectId,
    papers.map((p) => p.id),
  );
  const byKey = new Map(cells.map((c) => [`${c.paper_id}:${c.column_key}`, c]));
  const header = [
    'Ref',
    'Title',
    'Year',
    'DOI',
    'Basis',
    ...columns.flatMap((c) => [
      c.label,
      `${c.label} (source passage)`,
      `${c.label} (status)`,
    ]),
  ];
  const rows = papers.map((p) => [
    p.ref,
    p.title,
    p.year,
    p.doi,
    p.fulltext_status === 'read' ? 'full text' : 'abstract',
    ...columns.flatMap((c) => {
      const cell = byKey.get(`${p.id}:${c.key}`);
      return [
        cell?.value ?? '',
        cell?.quote ?? '',
        cell
          ? `${cell.status}${cell.edited ? ' (edited)' : ''}`
          : 'not extracted',
      ];
    }),
  ]);
  return csv([header, ...rows]);
}

export async function gapsCsv(projectId: string) {
  const gaps = await listGaps(projectId, { view: 'all_including_closed' });
  return csv([
    [
      'Code',
      'Title',
      'Status',
      'Grade',
      'Origin',
      'Types',
      'Supporting',
      'Related',
      'Opposing',
      'Addressing',
      'Statement',
      'Unresolved',
      'Last validated',
    ],
    ...gaps.map((g) => [
      g.code,
      g.title,
      STATUS_LABELS[g.status],
      g.grade ?? '',
      ORIGIN_LABELS[g.origin],
      g.types.join('; '),
      g.evidenceCounts.supporting,
      g.evidenceCounts.related,
      g.evidenceCounts.opposing,
      g.evidenceCounts.addressing,
      g.statement,
      g.unresolved ?? '',
      g.last_validated_at ?? '',
    ]),
  ]);
}

const bibKey = (p: Paper, i: number) =>
  `${(p.authors[0]?.name.split(/\s+/).at(-1) ?? 'anon').replace(/[^A-Za-z]/g, '').toLowerCase() || 'anon'}${p.year ?? 'nd'}_${i + 1}`;
const bibEsc = (s: string) => s.replace(/[{}\\]/g, '');

export async function bibliography(
  projectId: string,
  format: 'bibtex' | 'ris',
  scope: 'included' | 'all' = 'included',
  gapId?: string,
) {
  let papers = await allPapers(projectId, scope === 'all' ? undefined : 'included');
  if (gapId) {
    const ids = new Set((await listEvidence(gapId)).map((e) => e.paper_id));
    papers = (await allPapers(projectId)).filter((p) => ids.has(p.id));
  }
  if (format === 'bibtex') {
    return papers
      .map((p, i) =>
        [
          `@article{${bibKey(p, i)},`,
          `  title = {${bibEsc(p.title)}},`,
          `  author = {${bibEsc(p.authors.map((a) => a.name).join(' and '))}},`,
          p.year ? `  year = {${p.year}},` : null,
          p.venue ? `  journal = {${bibEsc(p.venue)}},` : null,
          p.doi ? `  doi = {${p.doi}},` : null,
          p.url ? `  url = {${p.url}},` : null,
          '}',
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .join('\n\n');
  }
  return papers
    .map((p) =>
      [
        `TY  - ${p.study_type === 'review' ? 'JOUR' : 'JOUR'}`,
        `TI  - ${p.title}`,
        ...p.authors.map((a) => `AU  - ${a.name}`),
        p.year ? `PY  - ${p.year}` : null,
        p.venue ? `JO  - ${p.venue}` : null,
        p.doi ? `DO  - ${p.doi}` : null,
        p.url ? `UR  - ${p.url}` : null,
        p.study_type
          ? `KW  - ${STUDY_TYPE_LABELS[p.study_type as keyof typeof STUDY_TYPE_LABELS] ?? p.study_type}`
          : null,
        'ER  - ',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

export async function gapMarkdown(gapId: string) {
  const gap = (await getGap(gapId))!;
  return snapshotMarkdown(
    await buildSnapshot(gap.project_id, [gapId]),
    gap.assessment ? 'opportunity' : 'validation',
  );
}
