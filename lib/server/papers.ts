/**
 * Project papers. Records from every search are deduplicated by DOI, PubMed id, arXiv id or
 * normalized title (the same keys as `mergeResults`), keeping every provider and every search that
 * found the paper as provenance.
 */
import 'server-only';
import { combine, mergeKeys } from '@/lib/research/sources';
import type { FoundPaper, ProviderId } from '@/lib/research/sources/types';
import type { FullTextSection } from '@/lib/research/sources/providers';
import { db, json, keyOf, newId, now, seq } from './db';
import { deleteObject, getObject, putObject } from './storage';

export type Provenance = {
  search_id: string;
  query: string;
  provider: string;
  purpose: string;
  at: string;
};
export type Paper = {
  id: string;
  project_id: string;
  ref: string;
  title: string;
  authors: { name: string }[];
  year: number | null;
  venue: string | null;
  doi: string | null;
  pmid: string | null;
  pmcid: string | null;
  arxiv_id: string | null;
  s2_id: string | null;
  openalex_id: string | null;
  /** Source subject keywords (OpenAlex). */
  keywords: string[];
  /** Broad subject fields from the source (OpenAlex or Semantic Scholar). */
  fields: string[];
  /** OpenAlex ids of cited works; null until a source has reported them. */
  references: string[] | null;
  url: string | null;
  oa_url: string | null;
  pdf_url: string | null;
  abstract: string | null;
  study_type: string | null;
  is_preprint: boolean;
  is_retracted: boolean;
  cited_by: number | null;
  providers: ProviderId[];
  found_by: Provenance[];
  origin: string;
  relevance: number | null;
  screening: 'pending' | 'included' | 'excluded';
  screen_reason: string | null;
  screen_actor: string | null;
  fulltext_status: 'none' | 'unavailable' | 'read' | 'failed';
  notes: string | null;
  tags: string[];
  notices: { type: string; date: string | null; doi: string }[];
  created_at: string;
  updated_at: string;
};
type PaperRow = Record<string, any>;

export function toPaper(row: PaperRow): Paper {
  return {
    id: row.id,
    project_id: row.project_id,
    ref: row.ref,
    title: row.title,
    authors: json(row.authors_json, []),
    year: row.year,
    venue: row.venue,
    doi: row.doi,
    pmid: row.pmid,
    pmcid: row.pmcid,
    arxiv_id: row.arxiv_id,
    s2_id: row.s2_id,
    openalex_id: row.openalex_id ?? null,
    keywords: json(row.keywords_json, []),
    fields: json(row.fields_json, []),
    references: json<string[] | null>(row.references_json, null),
    url: row.url,
    oa_url: row.oa_url,
    pdf_url: row.pdf_url,
    abstract: row.abstract,
    study_type: row.study_type,
    is_preprint: Boolean(row.is_preprint),
    is_retracted: Boolean(row.is_retracted),
    cited_by: row.cited_by,
    providers: json(row.providers_json, []),
    found_by: json(row.found_by_json, []),
    origin: row.origin,
    relevance: row.relevance,
    screening: row.screening,
    screen_reason: row.screen_reason,
    screen_actor: row.screen_actor,
    fulltext_status: row.fulltext_status,
    notes: row.notes,
    tags: json(row.tags_json, []),
    notices: json(row.notices_json, []),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function asFound(paper: Paper): FoundPaper {
  return {
    id: paper.id,
    title: paper.title,
    authors: paper.authors,
    year: paper.year,
    venue: paper.venue,
    doi: paper.doi,
    abstract: paper.abstract,
    cited_by_count: paper.cited_by,
    is_oa: Boolean(paper.oa_url || paper.pdf_url),
    oa_url: paper.oa_url,
    pdf_url: paper.pdf_url,
    type: null,
    is_retracted: paper.is_retracted,
    providers: paper.providers,
    pmid: paper.pmid,
    pmcid: paper.pmcid,
    arxiv_id: paper.arxiv_id,
    s2_id: paper.s2_id,
    openalex_id: paper.openalex_id,
    keywords: paper.keywords,
    fields: paper.fields,
    references: paper.references ?? undefined,
    url: paper.url,
    study_type: paper.study_type as FoundPaper['study_type'],
    is_preprint: paper.is_preprint,
    journal: null,
    tldr: null,
  };
}

/** Every paper field except the heavy full text, for listings. */
const LIST_FIELDS = [
  'id', 'project_id', 'ref', 'title', 'authors_json', 'year', 'venue', 'doi', 'pmid', 'pmcid', 'arxiv_id', 's2_id', 'openalex_id', 'keywords_json', 'fields_json', 'references_json', 'url', 'oa_url', 'pdf_url',
  'abstract', 'study_type', 'is_preprint', 'is_retracted', 'cited_by', 'providers_json', 'keys_json', 'found_by_json', 'origin', 'relevance',
  'screening', 'screen_reason', 'screen_actor', 'fulltext_status', 'notes', 'tags_json', 'notices_json', 'created_at', 'updated_at',
];

const nextRef = async (projectId: string) => {
  const count = await db.count('papers', { project_id: projectId });
  return `P-${String(count + 1).padStart(3, '0')}`;
};

const linkKeys = async (projectId: string, keys: string[], paperId: string) => {
  for (const key of keys)
    await db.create('paper_keys', keyOf(projectId, key), { project_id: projectId, key, paper_id: paperId });
};

/** Inserts or merges one found paper. Returns the stored paper and whether it was new to the project. */
export async function upsertPaper(
  projectId: string,
  found: FoundPaper,
  provenance: Omit<Provenance, 'at'>,
  origin = 'discovery',
): Promise<{ paper: Paper; isNew: boolean }> {
  const keys = mergeKeys(found);
  const hit = keys.length
    ? (await db.getMany<{ paper_id: string }>('paper_keys', keys.map((k) => keyOf(projectId, k))))[0]
    : undefined;
  const at = now();
  const entry: Provenance = { ...provenance, at };
  const currentRow = hit ? await db.get<PaperRow>('papers', hit.paper_id) : undefined;
  if (currentRow) {
    const current = toPaper(currentRow);
    const merged = combine(asFound(current), found);
    const foundBy = current.found_by.some(
      (p) => p.search_id === entry.search_id,
    )
      ? current.found_by
      : [...current.found_by, entry].slice(-50);
    await db.update('papers', current.id, {
      title: current.title,
      authors_json: JSON.stringify(merged.authors),
      year: merged.year,
      venue: merged.venue,
      doi: merged.doi,
      pmid: merged.pmid,
      pmcid: merged.pmcid,
      arxiv_id: merged.arxiv_id,
      s2_id: merged.s2_id ?? null,
      openalex_id: merged.openalex_id ?? null,
      keywords_json: JSON.stringify(merged.keywords ?? []),
      fields_json: JSON.stringify(merged.fields ?? []),
      references_json: merged.references ? JSON.stringify(merged.references) : null,
      url: merged.url,
      oa_url: merged.oa_url,
      pdf_url: merged.pdf_url,
      abstract: merged.abstract,
      study_type: merged.study_type,
      is_preprint: merged.is_preprint ? 1 : 0,
      is_retracted: merged.is_retracted ? 1 : 0,
      cited_by: merged.cited_by_count,
      providers_json: JSON.stringify(merged.providers),
      found_by_json: JSON.stringify(foundBy),
      updated_at: at,
    });
    await linkKeys(projectId, mergeKeys(merged), current.id);
    return { paper: (await getPaper(current.id))!, isNew: false };
  }
  const id = newId();
  await db.set('papers', id, {
    project_id: projectId,
    ref: await nextRef(projectId),
    title: found.title,
    authors_json: JSON.stringify(found.authors),
    year: found.year,
    venue: found.venue,
    doi: found.doi,
    pmid: found.pmid,
    pmcid: found.pmcid,
    arxiv_id: found.arxiv_id,
    s2_id: found.s2_id ?? null,
    openalex_id: found.openalex_id ?? null,
    keywords_json: JSON.stringify(found.keywords ?? []),
    fields_json: JSON.stringify(found.fields ?? []),
    references_json: found.references ? JSON.stringify(found.references) : null,
    url: found.url,
    oa_url: found.oa_url,
    pdf_url: found.pdf_url,
    abstract: found.abstract,
    study_type: found.study_type,
    is_preprint: found.is_preprint ? 1 : 0,
    is_retracted: found.is_retracted ? 1 : 0,
    cited_by: found.cited_by_count,
    providers_json: JSON.stringify(found.providers),
    keys_json: JSON.stringify(keys),
    found_by_json: JSON.stringify([entry]),
    origin,
    created_at: at,
    updated_at: at,
  });
  await linkKeys(projectId, keys, id);
  return { paper: (await getPaper(id))!, isNew: true };
}

export async function getPaper(id: string) {
  const row = await db.get<PaperRow>('papers', id);
  return row ? toPaper(row) : null;
}

export async function paperInProject(projectId: string, paperId: string) {
  const row = await db.get<PaperRow>('papers', paperId);
  return row && row.project_id === projectId ? toPaper(row) : null;
}

const listed = async (projectId: string, screening?: string) => {
  const where: Record<string, unknown> = { project_id: projectId };
  if (screening && screening !== 'all') where.screening = screening;
  return db.find<PaperRow>('papers', where, {
    select: LIST_FIELDS,
    orderBy: [['relevance', 'desc'], 'ref'],
  });
};

export async function listPapers(
  projectId: string,
  filter: {
    screening?: string;
    q?: string;
    limit?: number;
    offset?: number;
  } & PaperFacetFilter = {},
) {
  let rows = await listed(projectId, filter.screening);
  if (filter.q) {
    // SQLite LIKE was case-insensitive for ASCII.
    const q = filter.q.toLowerCase();
    rows = rows.filter(
      (r) =>
        String(r.title ?? '').toLowerCase().includes(q) ||
        String(r.abstract ?? '').toLowerCase().includes(q),
    );
  }
  // Facet counts describe the search result before facet filters, so every option stays pickable.
  const facets = paperFacets(rows);
  rows = rows.filter((r) => matchesFacets(r, filter));
  if (filter.sort === 'year_desc' || filter.sort === 'year_asc') {
    const dir = filter.sort === 'year_desc' ? -1 : 1;
    rows = [...rows].sort(
      (a, b) => dir * ((a.year ?? -Infinity) - (b.year ?? -Infinity)) || 0,
    );
  } else if (filter.sort === 'cited') {
    rows = [...rows].sort((a, b) => (b.cited_by ?? -1) - (a.cited_by ?? -1));
  }
  const offset = filter.offset ?? 0;
  const limit = Math.min(filter.limit ?? 50, 500);
  return {
    total: rows.length,
    papers: rows.slice(offset, offset + limit).map(toPaper),
    facets,
  };
}

/** Multi-value facet filters: values within one facet are OR'd, facets are AND'd. */
export type PaperFacetFilter = {
  year?: number[];
  method?: string[];
  venue?: string[];
  tag?: string[];
  sort?: 'year_desc' | 'year_asc' | 'cited';
};

export type FacetCounts = {
  year: { value: string; n: number }[];
  method: { value: string; n: number }[];
  venue: { value: string; n: number }[];
  tag: { value: string; n: number }[];
};

function matchesFacets(r: PaperRow, f: PaperFacetFilter) {
  if (f.year?.length && (r.year == null || !f.year.includes(r.year))) return false;
  if (f.method?.length && !f.method.includes(r.study_type ?? '')) return false;
  if (f.venue?.length && !f.venue.includes(r.venue ?? '')) return false;
  if (f.tag?.length) {
    const tags = json<string[]>(r.tags_json, []);
    if (!f.tag.some((t) => tags.includes(t))) return false;
  }
  return true;
}

function paperFacets(rows: PaperRow[]): FacetCounts {
  const count = (values: (string | null | undefined)[]) => {
    const m = new Map<string, number>();
    for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
    return [...m].map(([value, n]) => ({ value, n }));
  };
  return {
    year: count(rows.map((r) => (r.year == null ? null : String(r.year)))).sort(
      (a, b) => Number(b.value) - Number(a.value),
    ),
    method: count(rows.map((r) => r.study_type)).sort((a, b) => b.n - a.n),
    venue: count(rows.map((r) => r.venue)).sort((a, b) => b.n - a.n).slice(0, 100),
    tag: count(rows.flatMap((r) => json<string[]>(r.tags_json, []))).sort(
      (a, b) => b.n - a.n,
    ),
  };
}

/** Complete corpus for reports/exports and internal analysis; HTTP lists remain paginated. */
export async function allPapers(projectId: string, screening?: string): Promise<Paper[]> {
  return (await listed(projectId, screening)).map(toPaper);
}

export async function setScreening(
  paperId: string,
  decision: Paper['screening'],
  reason: string | null,
  actor: 'engine' | 'user',
  relevance?: number | null,
  phase: 'abstract' | 'full_text' = 'abstract',
) {
  const current = await getPaper(paperId);
  // An engine pass never overrides a user's own decision.
  if (!current || (actor === 'engine' && current.screen_actor === 'user'))
    return;
  await db.update('papers', paperId, {
    screening: decision,
    screen_reason: reason,
    screen_actor: actor,
    ...(relevance != null ? { relevance } : {}),
    updated_at: now(),
  });
  const id = seq();
  await db.set('screening_log', String(id), {
    id,
    project_id: current.project_id,
    paper_id: paperId,
    decision,
    reason,
    actor,
    created_at: now(),
    phase,
  });
}

export const screeningLog = async (paperId: string) =>
  (
    await db.find<{
      id: number;
      decision: string;
      reason: string | null;
      actor: string;
      created_at: string;
    }>('screening_log', { paper_id: paperId }, { orderBy: ['id'] })
  ).map(({ decision, reason, actor, created_at }) => ({ decision, reason, actor, created_at }));

/** Storage key of a paper's full text (sections JSON). Lives under the project's prefix. */
export const fullTextKey = (projectId: string, paperId: string) => `projects/${projectId}/fulltext/${paperId}.json`;

type FullTextRow = { project_id: string; fulltext_key?: string | null; fulltext_json?: string | null };

/**
 * Full text lives in object storage (the `objects` table), not in the paper document, which keeps
 * only the status, the object key and sizes.
 */
export async function saveFullText(
  paperId: string,
  status: Paper['fulltext_status'],
  sections: FullTextSection[] | null,
) {
  const row = await db.get<FullTextRow>('papers', paperId);
  if (!row) return;
  const key = fullTextKey(row.project_id, paperId);
  if (sections) {
    await putObject(key, new TextEncoder().encode(JSON.stringify(sections)), 'application/json');
  } else if (row.fulltext_key) {
    await deleteObject(row.fulltext_key);
  }
  await db.update('papers', paperId, {
    fulltext_status: status,
    fulltext_key: sections ? key : null,
    fulltext_chars: sections ? sections.reduce((n, s) => n + s.heading.length + s.paragraphs.reduce((m, t) => m + t.length, 0), 0) : 0,
    fulltext_sections: sections?.length ?? 0,
    fulltext_json: null,
    updated_at: now(),
  });
}

export async function fullTextOf(paperId: string): Promise<FullTextSection[] | null> {
  const row = await db.get<FullTextRow>('papers', paperId);
  if (!row) return null;
  if (row.fulltext_key) {
    const bytes = await getObject(row.fulltext_key);
    return bytes ? json<FullTextSection[] | null>(new TextDecoder().decode(bytes), null) : null;
  }
  // Documents written before full text moved to Storage.
  return json(row.fulltext_json, null);
}

/** The text a reader may cite, labelled by basis. Abstract-only papers are never treated as full text. */
export async function readableText(
  paper: Paper,
  maxChars = 24_000,
): Promise<{
  text: string;
  basis: 'full_text' | 'abstract' | 'none';
  sections: FullTextSection[] | null;
}> {
  if (paper.fulltext_status === 'read') {
    const sections = await fullTextOf(paper.id);
    if (sections?.length) {
      const text = sections
        .map((s) => `## ${s.heading}\n${s.paragraphs.join('\n')}`)
        .join('\n\n')
        .slice(0, maxChars);
      return { text, basis: 'full_text', sections };
    }
  }
  if (paper.abstract?.trim())
    return { text: paper.abstract.trim(), basis: 'abstract', sections: null };
  return { text: '', basis: 'none', sections: null };
}

/** The section heading containing a verbatim quote, when full text is available. */
export function sectionOf(
  sections: FullTextSection[] | null,
  quote: string,
): string | null {
  if (!sections || !quote) return null;
  const needle = quote.replace(/\s+/g, ' ').trim();
  for (const section of sections)
    if (section.paragraphs.some((p) => p.replace(/\s+/g, ' ').includes(needle)))
      return section.heading;
  return null;
}

export async function updatePaperNotes(
  paperId: string,
  patch: { notes?: string | null; tags?: string[] },
) {
  if (patch.notes !== undefined)
    await db.update('papers', paperId, { notes: patch.notes, updated_at: now() });
  if (patch.tags !== undefined)
    await db.update('papers', paperId, { tags_json: JSON.stringify(patch.tags.slice(0, 20)), updated_at: now() });
}

export async function recordSearch(input: {
  projectId: string;
  jobId?: string | null;
  gapId?: string | null;
  purpose: string;
  query: string;
  provider: string;
  filters?: unknown;
  found: number;
  newPapers: number;
  status: 'ok' | 'failed';
  error?: string | null;
}) {
  const id = newId();
  await db.set('searches', id, {
    project_id: input.projectId,
    job_id: input.jobId ?? null,
    gap_id: input.gapId ?? null,
    purpose: input.purpose,
    query: input.query,
    provider: input.provider,
    filters_json: JSON.stringify(input.filters ?? {}),
    found: input.found,
    new_papers: input.newPapers,
    status: input.status,
    error: input.error?.slice(0, 300) ?? null,
    created_at: now(),
  });
  return id;
}

export const listSearches = (projectId: string, gapId?: string) =>
  db.find<{
    id: string;
    purpose: string;
    query: string;
    provider: string;
    found: number;
    new_papers: number;
    status: string;
    error: string | null;
    created_at: string;
    gap_id: string | null;
  }>('searches', gapId ? { project_id: projectId, gap_id: gapId } : { project_id: projectId }, { orderBy: ['created_at'] });
