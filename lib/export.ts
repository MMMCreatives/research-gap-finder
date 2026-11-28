import 'server-only';
import { STUDY_TYPE_LABELS } from '@/lib/research/sources';
import { STATUS_LABELS, originLabel } from '@/lib/research/taxonomy';
import { VISIBLE_COLUMNS } from './engine/discover';
import { HOSTED_URL, SITE } from './site';
import { getProject, listCells, listEvidence, listGaps, listPapers, refOf, type Paper } from './store';

export const EXPORT_FORMATS = ['bibtex', 'ris', 'csv', 'markdown'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

const bibKey = (p: Paper, i: number) =>
  `${(p.authors[0]?.name.split(/\s+/).at(-1) ?? 'anon').replace(/[^A-Za-z]/g, '').toLowerCase() || 'anon'}${p.year ?? 'nd'}_${i + 1}`;
const bibEsc = (s: string) => s.replace(/[{}\\]/g, '');

export function bibtex(papers: Paper[]) {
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

export function ris(papers: Paper[]) {
  return papers
    .map((p) =>
      [
        'TY  - JOUR',
        `TI  - ${p.title}`,
        ...p.authors.map((a) => `AU  - ${a.name}`),
        p.year ? `PY  - ${p.year}` : null,
        p.venue ? `JO  - ${p.venue}` : null,
        p.doi ? `DO  - ${p.doi}` : null,
        p.url ? `UR  - ${p.url}` : null,
        p.study_type ? `KW  - ${STUDY_TYPE_LABELS[p.study_type as keyof typeof STUDY_TYPE_LABELS] ?? p.study_type}` : null,
        'ER  - ',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

const csvCell = (value: unknown) => {
  const text = value === null || value === undefined ? '' : String(value);
  // Leading = + - @ would run as a formula in spreadsheet apps.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function matrixCsv(projectId: string) {
  const [papers, cells] = await Promise.all([listPapers(projectId, 'included'), listCells(projectId)]);
  const byKey = new Map(cells.map((c) => [`${c.paper_id}:${c.column_key}`, c]));
  const header = ['Reference', 'Title', 'Year', 'DOI', ...VISIBLE_COLUMNS.flatMap((c) => [c.label, `${c.label}: exact passage`])];
  const rows = papers.map((p) => [
    refOf(p),
    p.title,
    p.year,
    p.doi,
    ...VISIBLE_COLUMNS.flatMap((col) => {
      const c = byKey.get(`${p.id}:${col.key}`);
      return [c?.status === 'done' ? c.value : c?.status === 'not_reported' ? 'Not reported' : '', c?.quote ?? ''];
    }),
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

const md = (s: string) => s.replace(/([\\`*_[\]<>])/g, '\\$1');

export async function gapsMarkdown(projectId: string) {
  const project = (await getProject(projectId))!;
  const [gaps, papers] = await Promise.all([listGaps(projectId), listPapers(projectId, 'included')]);
  const lines = [
    `# Research gaps: ${md(project.title)}`,
    '',
    `Topic: ${md(project.topic)}`,
    `Generated ${new Date().toISOString().slice(0, 10)} from ${papers.length} included papers. Candidates describe this sample only; a gap that was not found in these searches is not proof that no such work exists.`,
    '',
  ];
  for (const gap of gaps.filter((g) => g.status !== 'rejected')) {
    const evidence = await listEvidence(gap.id);
    lines.push(`## ${md(gap.title)}`, '');
    lines.push(`- Status: ${STATUS_LABELS[gap.status]}`);
    lines.push(`- Origin: ${originLabel(gap.origin, gap.described_by)}`);
    lines.push('', md(gap.statement), '');
    if (gap.known) lines.push(`**What is known.** ${md(gap.known)}`, '');
    if (gap.unresolved) lines.push(`**Open question.** ${md(gap.unresolved)}`, '');
    if (gap.why_matters) lines.push(`**Why it may matter.** ${md(gap.why_matters)}`, '');
    if (gap.boundaries) lines.push(`**Boundaries.** ${md(gap.boundaries)}`, '');
    if (evidence.length) {
      lines.push('**Evidence**', '');
      for (const e of evidence) {
        const ref = refOf({ authors: e.paper_authors, year: e.paper_year, title: e.paper_title });
        const link = e.paper_doi ? ` https://doi.org/${e.paper_doi}` : e.paper_url ? ` ${e.paper_url}` : '';
        lines.push(`- ${md(ref)}, *${md(e.paper_title)}*${link}${e.quote ? `: "${md(e.quote)}" (${e.basis.replace('_', ' ')})` : e.note ? `: ${md(e.note)}` : ''}`);
      }
      lines.push('');
    }
    if (gap.check_result) {
      lines.push(`**Literature check.** ${md(gap.check_result.note)}`, '');
      for (const f of gap.check_result.found) lines.push(`- ${md(f.title)} (${f.year ?? 'n.d.'}) ${f.url}`);
      lines.push('');
    }
  }
  lines.push('---', '', `Made with ${SITE.name} ${SITE.edition}. Deeper full-text runs, monitoring and reports: ${HOSTED_URL}`);
  return lines.join('\n');
}

export async function exportFile(projectId: string, format: ExportFormat) {
  const project = (await getProject(projectId))!;
  const slug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'project';
  switch (format) {
    case 'bibtex':
      return { body: bibtex(await listPapers(projectId, 'included')), type: 'application/x-bibtex', name: `${slug}.bib` };
    case 'ris':
      return { body: ris(await listPapers(projectId, 'included')), type: 'application/x-research-info-systems', name: `${slug}.ris` };
    case 'csv':
      return { body: '﻿' + (await matrixCsv(projectId)), type: 'text/csv; charset=utf-8', name: `${slug}-matrix.csv` };
    case 'markdown':
      return { body: await gapsMarkdown(projectId), type: 'text/markdown; charset=utf-8', name: `${slug}-gaps.md` };
  }
}
