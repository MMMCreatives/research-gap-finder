/**
 * One search across the chosen source groups: every service is asked at once, results are merged by
 * DOI, PubMed id, arXiv id or normalized title, filters a service could not apply are applied here,
 * and the list is ranked. A failing service is reported in `runs`, never fatal.
 */
import { fuse } from '../relevance';
import { doiKey, titleKey } from './classify';
import { searchArxiv, searchCrossref, searchEuropePmc, searchOpenAlex, searchOpenReview, searchPubmed, searchSemanticScholar, type ProviderSearch } from './providers';
import { JOURNAL_TIER_ORDER, type FoundPaper, type ProviderId, type ProviderRun, type SearchFilters, type SearchInput, type SearchOutput, type SourceGroup } from './types';

export * from './types';
export { classifyStudy, doiKey, titleKey } from './classify';

export const GROUP_PROVIDERS: Record<SourceGroup, ProviderId[]> = {
  papers: ['openalex', 'semantic_scholar', 'crossref'],
  medical: ['pubmed', 'europepmc'],
  preprints: ['arxiv', 'europepmc', 'openreview'],
};

export const SOURCE_GROUP_INFO: Record<SourceGroup, { label: string; detail: string }> = {
  papers: { label: 'All disciplines', detail: 'OpenAlex, Semantic Scholar and Crossref' },
  medical: { label: 'Biomedical', detail: 'PubMed and Europe PMC' },
  preprints: { label: 'Preprints', detail: 'arXiv, Europe PMC preprints and OpenReview' },
};

/** Identity keys for a record (provenance is kept by the caller). */
export function mergeKeys(paper: Pick<FoundPaper, 'doi' | 'pmid' | 'arxiv_id' | 'title'>): string[] {
  const keys: string[] = [];
  const doi = doiKey(paper.doi);
  if (doi) keys.push(`doi:${doi}`);
  if (paper.pmid) keys.push(`pmid:${paper.pmid}`);
  if (paper.arxiv_id) keys.push(`arxiv:${paper.arxiv_id.replace(/v\d+$/, '')}`);
  const title = titleKey(paper.title);
  if (title.length > 20) keys.push(`title:${title}`);
  return keys;
}

const AUTHOR_ORDER_PROVIDERS = new Set<ProviderId>(['pubmed', 'europepmc']);
const ordersAuthors = (paper: FoundPaper) => paper.authors.length > 0 && paper.providers.some((p) => AUTHOR_ORDER_PROVIDERS.has(p));

function authorsOf(into: FoundPaper, from: FoundPaper): Pick<FoundPaper, 'authors' | 'extra_author_count'> {
  const trusted = ordersAuthors(into), fromTrusted = ordersAuthors(from);
  const keep = trusted !== fromTrusted ? (trusted ? into : from) : into.authors.length >= from.authors.length ? into : from;
  return { authors: keep.authors, extra_author_count: keep.extra_author_count };
}

/** Fills the empty fields of `into` from `from`; the longer abstract wins. */
export function combine(into: FoundPaper, from: FoundPaper): FoundPaper {
  const pick = <K extends keyof FoundPaper>(key: K) => (into[key] === null || into[key] === undefined || into[key] === '' ? from[key] : into[key]);
  return {
    ...into,
    providers: [...new Set([...into.providers, ...from.providers])],
    doi: pick('doi'), pmid: pick('pmid'), pmcid: pick('pmcid'), arxiv_id: pick('arxiv_id'), s2_id: pick('s2_id'), year: pick('year'), venue: pick('venue'),
    abstract: (into.abstract?.length ?? 0) >= (from.abstract?.length ?? 0) ? into.abstract : from.abstract,
    cited_by_count: Math.max(into.cited_by_count ?? -1, from.cited_by_count ?? -1) < 0 ? null : Math.max(into.cited_by_count ?? 0, from.cited_by_count ?? 0),
    is_oa: into.is_oa || from.is_oa, pdf_url: pick('pdf_url'), oa_url: pick('oa_url'), url: pick('url'),
    study_type: into.study_type ?? from.study_type,
    is_preprint: into.is_preprint && from.is_preprint,
    is_retracted: Boolean(into.is_retracted || from.is_retracted),
    journal: into.journal?.tier ? into.journal : from.journal?.tier ? from.journal : into.journal ?? from.journal,
    tldr: pick('tldr'),
    openalex_id: pick('openalex_id'),
    keywords: into.keywords?.length ? into.keywords : from.keywords,
    fields: into.fields?.length ? into.fields : from.fields,
    references: (into.references?.length ?? -1) >= (from.references?.length ?? -1) ? into.references : from.references,
    ...authorsOf(into, from),
  };
}

/** Merges ranked lists; a paper's score adds 1/(rank+1) per list it appears in. */
export function mergeResults(lists: FoundPaper[][]): FoundPaper[] {
  const byKey = new Map<string, number>();
  const merged: (FoundPaper | null)[] = [];
  const parent: number[] = [];
  const root = (index: number): number => {
    while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; }
    return index;
  };
  for (const list of lists) {
    list.forEach((paper, rank) => {
      const keys = mergeKeys(paper);
      const matches = [...new Set(keys.flatMap((key) => (byKey.has(key) ? [root(byKey.get(key)!)] : [])))].sort((a, b) => a - b);
      const score = 1 / (rank + 1);
      const index = matches[0] ?? merged.length;
      if (matches.length) {
        for (const other of matches.slice(1)) {
          merged[index] = { ...combine(merged[index]!, merged[other]!), score: merged[index]!.score! + merged[other]!.score! };
          parent[other] = index;
          merged[other] = null;
        }
        merged[index] = { ...combine(merged[index]!, paper), score: merged[index]!.score! + score };
      } else {
        parent.push(index);
        merged.push({ ...paper, score });
      }
      for (const key of keys) byKey.set(key, index);
    });
  }
  return merged.filter((paper): paper is FoundPaper => paper !== null);
}

export function applyFilters(papers: FoundPaper[], filters: SearchFilters): FoundPaper[] {
  const minTier = filters.journalTier ? JOURNAL_TIER_ORDER.indexOf(filters.journalTier) : -1;
  return papers.filter((paper) => {
    if (filters.excludeRetracted !== false && paper.is_retracted) return false;
    if (filters.excludePreprints && paper.is_preprint) return false;
    if (filters.fromYear && (paper.year === null || paper.year < filters.fromYear)) return false;
    if (filters.toYear && (paper.year === null || paper.year > filters.toYear)) return false;
    if (filters.openAccess && !paper.is_oa && !paper.pdf_url) return false;
    if (filters.minCitations && (paper.cited_by_count ?? 0) < filters.minCitations) return false;
    if (filters.studyTypes?.length && (!paper.study_type || !filters.studyTypes.includes(paper.study_type))) return false;
    if (minTier >= 0 && (!paper.journal?.tier || JOURNAL_TIER_ORDER.indexOf(paper.journal.tier) > minTier)) return false;
    return true;
  });
}

/**
 * Relevance order fuses the providers' rank order (the `score` from `mergeResults`) with local
 * text signals against the query (BM25, term coverage, hashed vector similarity), citations and
 * abstract availability. Without a query, only rank, citations and abstracts count.
 */
export function sortPapers(papers: FoundPaper[], sort: SearchInput['sort'] = 'relevance', query = ''): FoundPaper[] {
  const list = [...papers];
  if (sort === 'cited') return list.sort((a, b) => (b.cited_by_count ?? 0) - (a.cited_by_count ?? 0));
  if (sort === 'newest') return list.sort((a, b) => (b.publication_date || String(b.year ?? '')).localeCompare(a.publication_date || String(a.year ?? '')));
  const scored = fuse(
    query,
    list.map((p) => ({ text: `${p.title} ${p.abstract ?? ''} ${(p.keywords ?? []).join(' ')}`, rank: p.score ?? 0, citations: p.cited_by_count, hasAbstract: Boolean(p.abstract) })),
  );
  const order = list.map((paper, i) => ({ paper, value: scored[i].score, i }));
  return order.sort((a, b) => b.value - a.value || a.i - b.i).map((o) => o.paper);
}

/** Tests replace this to avoid the network. */
export const providerImpl = {
  openalex: searchOpenAlex,
  semantic_scholar: searchSemanticScholar,
  pubmed: searchPubmed,
  europepmc: searchEuropePmc,
  arxiv: searchArxiv,
  crossref: searchCrossref,
  openreview: searchOpenReview,
};

export async function searchSources(input: SearchInput): Promise<SearchOutput> {
  const filters: SearchFilters = { excludeRetracted: true, ...input.filters };
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
  const ask: ProviderSearch = { query: input.query, filters, limit: Math.min(100, Math.ceil(limit * (filters.studyTypes?.length || filters.journalTier ? 2.5 : 1.3))), sort: input.sort ?? 'relevance' };
  const groups = new Set(input.groups.length ? input.groups : (['papers'] as SourceGroup[]));
  const tasks: { provider: ProviderId; run: () => Promise<FoundPaper[]> }[] = [];
  if (groups.has('papers')) {
    tasks.push({ provider: 'openalex', run: () => providerImpl.openalex(ask) });
    tasks.push({ provider: 'semantic_scholar', run: () => providerImpl.semantic_scholar({ ...ask, limit: Math.min(ask.limit, 40) }) });
    tasks.push({ provider: 'crossref', run: () => providerImpl.crossref({ ...ask, limit: Math.min(ask.limit, 40) }) });
  }
  if (groups.has('medical')) {
    tasks.push({ provider: 'pubmed', run: () => providerImpl.pubmed(ask) });
    tasks.push({ provider: 'europepmc', run: () => providerImpl.europepmc(ask, 'medical') });
  }
  if (groups.has('preprints')) {
    tasks.push({ provider: 'arxiv', run: () => providerImpl.arxiv({ ...ask, limit: Math.min(ask.limit, 30) }) });
    tasks.push({ provider: 'europepmc', run: () => providerImpl.europepmc({ ...ask, filters: { ...filters, excludePreprints: false } }, 'preprints') });
    tasks.push({ provider: 'openreview', run: () => providerImpl.openreview({ ...ask, limit: Math.min(ask.limit, 40) }) });
  }
  const settled = await Promise.allSettled(tasks.map((task) => task.run()));
  const runs: ProviderRun[] = [];
  const lists: FoundPaper[][] = [];
  settled.forEach((result, index) => {
    const { provider } = tasks[index];
    if (result.status === 'fulfilled') {
      runs.push({ provider, count: result.value.length, status: 'ok' });
      lists.push(result.value);
    } else {
      runs.push({ provider, count: 0, status: 'failed', error: (result.reason as Error)?.message || 'failed' });
    }
  });
  const papers = sortPapers(applyFilters(mergeResults(lists), filters), input.sort, input.query).slice(0, limit);
  return { papers, runs };
}
