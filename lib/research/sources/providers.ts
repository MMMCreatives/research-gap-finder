/**
 * Scholarly services. All services here are free; keys only raise rate limits.
 *
 * - OpenAlex: api.openalex.org. Semantic Scholar Graph API. PubMed E-utilities. Europe PMC REST
 *   (also legal open-access full text for PMC articles). arXiv API. Crossref (DOI records,
 *   search, retractions and corrections). OpenReview (ML conference submissions). Unpaywall (legal
 *   open-access locations).
 *
 * Google Scholar (no API) is deliberately absent.
 */
import { config } from '../config';
import { classifyStudy, doiKey } from './classify';
import { SourceError, cleanAbstract, decodeXml, fetchSource, stripTags, xmlAll, xmlFirst } from './http';
import { emptyPaper, type FoundPaper, type JournalTier, type SearchFilters, type SearchSort, type StudyType } from './types';

export type ProviderSearch = { query: string; filters: SearchFilters; limit: number; sort: SearchSort };

const QUERY_NOISE = /[\\/:[\]{}^~!?<>=|&]/g;
export function cleanQuery(query: string): string {
  let text = (query || '').replace(QUERY_NOISE, ' ');
  if ((text.match(/"/g) || []).length % 2) text = text.replace(/"/g, ' ');
  return text.split(/\s+/).filter(Boolean).join(' ').slice(0, 300).trim();
}

const doiUrl = (doi: string | null) => (doi ? `https://doi.org/${doi}` : null);
const yearOf = (value: unknown) => {
  const match = String(value ?? '').match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
};
const text = (value: unknown) => (value === null || value === undefined || value === '' ? null : String(value));
const shortId = (value: unknown) => String(value ?? '').replace(/^https?:\/\/openalex\.org\//i, '');

// ------------------------------------------------------------------ OpenAlex

export function journalTier(hIndex: number | null): JournalTier | null {
  if (hIndex === null || !Number.isFinite(hIndex)) return null;
  if (hIndex >= 200) return 'top';
  if (hIndex >= 80) return 'high';
  if (hIndex >= 25) return 'medium';
  return 'low';
}

/** OpenAlex keeps abstracts as {word: [positions]}; put the words back in order. */
export function reconstructAbstract(index: unknown): string | null {
  if (!index || typeof index !== 'object') return null;
  const words: [number, string][] = [];
  for (const [word, positions] of Object.entries(index as Record<string, unknown>)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) if (typeof position === 'number') words.push([position, word]);
  }
  if (!words.length) return null;
  words.sort((a, b) => a[0] - b[0]);
  return words.map(([, word]) => word).join(' ');
}

function orderedAuthorships(work: any): any[] {
  const rank = (a: any) => (a?.author_position === 'first' ? 0 : a?.author_position === 'last' ? 2 : 1);
  return (Array.isArray(work?.authorships) ? work.authorships : [])
    .map((authorship: any, index: number) => ({ authorship, index }))
    .sort((a: any, b: any) => rank(a.authorship) - rank(b.authorship) || a.index - b.index)
    .map(({ authorship }: any) => authorship);
}

const OPENALEX = 'https://api.openalex.org';
const OPENALEX_SELECT = 'id,doi,title,display_name,publication_year,publication_date,type,authorships,primary_location,best_oa_location,locations,open_access,cited_by_count,abstract_inverted_index,is_retracted,ids,keywords,concepts,referenced_works,primary_topic';

function openAlexUrl(path: string, params: Record<string, string>) {
  const url = new URL(`${OPENALEX}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if (config.contactEmail) url.searchParams.set('mailto', config.contactEmail);
  if (config.openalexApiKey) url.searchParams.set('api_key', config.openalexApiKey);
  return url;
}

export function openAlexParams(input: ProviderSearch): Record<string, string> {
  const filters: string[] = [];
  const { filters: f } = input;
  if (f.fromYear) filters.push(`from_publication_date:${f.fromYear}-01-01`);
  if (f.toYear) filters.push(`to_publication_date:${f.toYear}-12-31`);
  if (f.openAccess) filters.push('open_access.is_oa:true');
  if (f.minCitations && f.minCitations > 0) filters.push(`cited_by_count:>${f.minCitations - 1}`);
  if (f.excludeRetracted !== false) filters.push('is_retracted:false');
  if (f.excludePreprints) filters.push('type:!preprint');
  if (f.studyTypes?.length && f.studyTypes.every((type) => type === 'review' || type === 'systematic-review' || type === 'meta-analysis')) filters.push('type:review');
  const params: Record<string, string> = { search: cleanQuery(input.query), per_page: String(Math.min(50, input.limit)), select: OPENALEX_SELECT };
  if (filters.length) params.filter = filters.join(',');
  if (input.sort === 'cited') params.sort = 'cited_by_count:desc';
  if (input.sort === 'newest') params.sort = 'publication_date:desc';
  return params;
}

export function openAlexToFound(work: any): FoundPaper {
  const authorships = orderedAuthorships(work);
  const primary = work?.primary_location || {};
  const best = work?.best_oa_location || {};
  const openAccess = work?.open_access || {};
  const locations: any[] = Array.isArray(work?.locations) ? work.locations : [];
  const pdfUrl = best.pdf_url || (primary.is_oa ? primary.pdf_url : null) || locations.find((l) => l?.is_oa && l?.pdf_url)?.pdf_url || null;
  const date = text(work?.publication_date);
  const year = Number.isInteger(work?.publication_year) ? work.publication_year : date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null;
  const ids = work?.ids || {};
  const doi = doiKey(work?.doi);
  const title = String(work?.title || work?.display_name || 'Untitled');
  const type = text(work?.type);
  const source = primary?.source;
  const isPreprint = type === 'preprint' || (source?.type === 'repository' && /arxiv|biorxiv|medrxiv|ssrn|preprint/i.test(String(source?.display_name || '')));
  const id = shortId(work?.id);
  return {
    ...emptyPaper(id, 'openalex'),
    title,
    authors: authorships.slice(0, 5).map((a: any) => ({
      name: String(a?.author?.display_name || a?.raw_author_name || 'Unknown'),
      id: shortId(a?.author?.id) || undefined,
      institution: a?.institutions?.[0]?.display_name ?? null,
    })),
    extra_author_count: Math.max(0, authorships.length - 5),
    year, publication_date: date,
    venue: text(source?.display_name) ?? text(best?.source?.display_name),
    doi,
    abstract: cleanAbstract(reconstructAbstract(work?.abstract_inverted_index)),
    cited_by_count: typeof work?.cited_by_count === 'number' ? work.cited_by_count : null,
    is_oa: Boolean(openAccess.is_oa ?? best.is_oa ?? false),
    oa_url: text(openAccess.oa_url) ?? text(best.landing_page_url) ?? text(pdfUrl),
    pdf_url: text(pdfUrl),
    type,
    is_retracted: Boolean(work?.is_retracted),
    pmid: String(ids.pmid || '').match(/(\d+)\/?$/)?.[1] ?? null,
    pmcid: String(ids.pmcid || '').match(/(PMC\d+)/i)?.[1] ?? null,
    url: doiUrl(doi) ?? (id ? `https://openalex.org/${id}` : null),
    study_type: classifyStudy({ title, labels: [type === 'review' ? 'review' : null] }),
    is_preprint: Boolean(isPreprint),
    journal: source?.display_name ? { name: String(source.display_name), h_index: null, tier: null } : null,
    openalex_id: id || null,
    keywords: openAlexKeywords(work),
    fields: text(work?.primary_topic?.field?.display_name) ? [String(work.primary_topic.field.display_name)] : undefined,
    references: Array.isArray(work?.referenced_works) ? work.referenced_works.map(shortId).filter(Boolean) : undefined,
  };
}

/** OpenAlex keywords, falling back to its concepts; at most 10. */
export function openAlexKeywords(work: any): string[] {
  const terms: string[] = [];
  const add = (items: unknown) => {
    for (const item of Array.isArray(items) ? items : []) {
      const value = text((item as any)?.display_name ?? (item as any)?.keyword);
      if (value && !terms.some((t) => t.toLowerCase() === value.toLowerCase())) terms.push(value);
    }
  };
  add(work?.keywords);
  if (!terms.length) add(work?.concepts);
  return terms.slice(0, 10);
}

export async function searchOpenAlex(input: ProviderSearch): Promise<FoundPaper[]> {
  const params = openAlexParams(input);
  if (!params.search) return [];
  const data = await fetchSource(openAlexUrl('works', params), { source: 'OpenAlex' });
  return (Array.isArray(data?.results) ? data.results : [])
    .filter((work: any) => work?.id && !['paratext', 'erratum', 'retraction', 'editorial'].includes(String(work?.type)))
    .map(openAlexToFound);
}

/** Works citing a DOI's OpenAlex record (forward citations), newest first. */
export async function openAlexCitedBy(doi: string, limit = 25, fromYear?: number): Promise<FoundPaper[]> {
  const clean = doiKey(doi);
  if (!clean) return [];
  const work = await fetchSource(openAlexUrl(`works/doi:${clean}`, { select: 'id' }), { source: 'OpenAlex' });
  const id = shortId(work?.id);
  if (!id) return [];
  const filter = [`cites:${id}`, 'is_retracted:false', ...(fromYear ? [`from_publication_date:${fromYear}-01-01`] : [])].join(',');
  const data = await fetchSource(openAlexUrl('works', { filter, per_page: String(Math.min(50, limit)), sort: 'publication_date:desc', select: OPENALEX_SELECT }), { source: 'OpenAlex' });
  return (Array.isArray(data?.results) ? data.results : []).map(openAlexToFound);
}

/** Works by OpenAlex id or DOI, up to 50 per request (OpenAlex OR filters). */
export async function openAlexWorks(by: 'ids' | 'dois', values: string[]): Promise<FoundPaper[]> {
  const clean = [...new Set(values.map((v) => (by === 'dois' ? doiKey(v) : shortId(v))).filter(Boolean))] as string[];
  const out: FoundPaper[] = [];
  for (let i = 0; i < clean.length; i += 50) {
    const chunk = clean.slice(i, i + 50);
    const filter = `${by === 'dois' ? 'doi' : 'ids.openalex'}:${chunk.join('|')}`;
    const data = await fetchSource(openAlexUrl('works', { filter, per_page: '50', select: OPENALEX_SELECT }), { source: 'OpenAlex' });
    out.push(...(Array.isArray(data?.results) ? data.results : []).map(openAlexToFound));
  }
  return out;
}

/** Works citing an OpenAlex work (forward citations), most cited first. */
export async function openAlexCiting(openalexId: string, limit = 20): Promise<FoundPaper[]> {
  const id = shortId(openalexId);
  if (!id) return [];
  const data = await fetchSource(
    openAlexUrl('works', { filter: `cites:${id},is_retracted:false`, per_page: String(Math.min(50, limit)), sort: 'cited_by_count:desc', select: OPENALEX_SELECT }),
    { source: 'OpenAlex' },
  );
  return (Array.isArray(data?.results) ? data.results : []).map(openAlexToFound);
}

// ------------------------------------------------------------------ Semantic Scholar

const S2_BASE = 'https://api.semanticscholar.org/graph/v1';
const S2_FIELDS = 'title,abstract,year,venue,authors,citationCount,externalIds,isOpenAccess,openAccessPdf,publicationTypes,publicationDate,tldr,journal,s2FieldsOfStudy';
const s2Headers = (): Record<string, string> => (config.semanticScholarApiKey ? { 'x-api-key': config.semanticScholarApiKey } : {});
const S2_PACE = { key: 'semantic_scholar', ms: 1100 };
const S2_TYPES: Partial<Record<StudyType, string>> = { 'meta-analysis': 'MetaAnalysis', review: 'Review', 'systematic-review': 'Review', 'clinical-trial': 'ClinicalTrial', rct: 'ClinicalTrial', 'case-report': 'CaseReport' };

export function s2ToFound(item: any): FoundPaper {
  const ids = item?.externalIds || {};
  const doi = doiKey(ids.DOI);
  const arxiv = ids.ArXiv ? String(ids.ArXiv) : null;
  const types: string[] = Array.isArray(item?.publicationTypes) ? item.publicationTypes : [];
  return {
    ...emptyPaper(`S2:${item?.paperId}`, 'semantic_scholar'),
    s2_id: item?.paperId ?? null,
    title: String(item?.title || 'Untitled'),
    authors: (Array.isArray(item?.authors) ? item.authors : []).slice(0, 5).map((a: any) => ({ name: String(a?.name || 'Unknown') })),
    extra_author_count: Math.max(0, (item?.authors?.length || 0) - 5),
    year: Number.isInteger(item?.year) ? item.year : null,
    publication_date: item?.publicationDate ?? null,
    venue: item?.journal?.name || item?.venue || null,
    doi,
    abstract: cleanAbstract(item?.abstract),
    cited_by_count: Number.isFinite(item?.citationCount) ? item.citationCount : null,
    is_oa: Boolean(item?.isOpenAccess),
    pdf_url: item?.openAccessPdf?.url || null,
    oa_url: item?.openAccessPdf?.url || null,
    pmid: ids.PubMed ? String(ids.PubMed) : null,
    pmcid: ids.PubMedCentral ? `PMC${String(ids.PubMedCentral).replace(/^PMC/i, '')}` : null,
    arxiv_id: arxiv,
    url: doiUrl(doi) ?? (item?.paperId ? `https://www.semanticscholar.org/paper/${item.paperId}` : null),
    study_type: classifyStudy({ title: item?.title, labels: types }),
    is_preprint: !doi && Boolean(arxiv),
    journal: item?.journal?.name || item?.venue ? { name: item?.journal?.name || item?.venue, h_index: null, tier: null } : null,
    tldr: item?.tldr?.text ?? null,
    fields: s2Fields(item),
  };
}

/** Semantic Scholar fields of study, deduplicated; undefined when the source gives none. */
function s2Fields(item: any): string[] | undefined {
  const list = Array.isArray(item?.s2FieldsOfStudy) ? item.s2FieldsOfStudy : [];
  const out = [...new Set(list.map((f: any) => String(f?.category ?? '').trim()).filter(Boolean))] as string[];
  return out.length ? out.slice(0, 5) : undefined;
}

export async function searchSemanticScholar(input: ProviderSearch): Promise<FoundPaper[]> {
  const query = cleanQuery(input.query);
  if (!query) return [];
  const url = new URL(`${S2_BASE}/paper/search`);
  url.searchParams.set('query', query);
  url.searchParams.set('limit', String(Math.min(100, input.limit)));
  url.searchParams.set('fields', S2_FIELDS);
  const f = input.filters;
  if (f.fromYear || f.toYear) url.searchParams.set('year', `${f.fromYear ?? ''}-${f.toYear ?? ''}`);
  if (f.minCitations) url.searchParams.set('minCitationCount', String(f.minCitations));
  if (f.openAccess) url.searchParams.set('openAccessPdf', '');
  const mapped = (f.studyTypes ?? []).map((type) => S2_TYPES[type]);
  if (mapped.length && mapped.every(Boolean)) url.searchParams.set('publicationTypes', [...new Set(mapped)].join(','));
  const data = await fetchSource(url, { source: 'Semantic Scholar', headers: s2Headers(), pace: S2_PACE });
  return (Array.isArray(data?.data) ? data.data : []).map(s2ToFound);
}

/** A paper's references (backward) or citations (forward), for snowballing. */
export async function semanticScholarLinks(paperId: string, direction: 'references' | 'citations', limit = 50): Promise<FoundPaper[]> {
  const url = new URL(`${S2_BASE}/paper/${encodeURIComponent(paperId)}/${direction}`);
  url.searchParams.set('limit', String(Math.min(1000, limit)));
  url.searchParams.set('fields', S2_FIELDS.replace(',tldr', ''));
  const data = await fetchSource(url, { source: 'Semantic Scholar', headers: s2Headers(), pace: S2_PACE });
  const key = direction === 'references' ? 'citedPaper' : 'citingPaper';
  return (Array.isArray(data?.data) ? data.data : []).map((row: any) => row?.[key]).filter((item: any) => item?.paperId).map(s2ToFound);
}

/** A paper by `DOI:10…`, `ARXIV:…`, `PMID:…` or S2 id. */
export async function semanticScholarPaper(id: string): Promise<FoundPaper | null> {
  const data = await fetchSource(`${S2_BASE}/paper/${encodeURIComponent(id)}?fields=${S2_FIELDS}`, { source: 'Semantic Scholar', headers: s2Headers(), pace: S2_PACE });
  return data?.paperId ? s2ToFound(data) : null;
}

// ------------------------------------------------------------------ PubMed

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const PUBMED_TYPES: Partial<Record<StudyType, string>> = {
  'meta-analysis': 'meta-analysis[pt]', 'systematic-review': 'systematic review[pt]', rct: 'randomized controlled trial[pt]',
  'clinical-trial': 'clinical trial[pt]', review: 'review[pt]', 'case-report': 'case reports[pt]', cohort: 'observational study[pt]',
};

function eutilsParams(url: URL) {
  url.searchParams.set('tool', 'researchgapfinder');
  if (config.contactEmail) url.searchParams.set('email', config.contactEmail);
  if (config.ncbiApiKey) url.searchParams.set('api_key', config.ncbiApiKey);
}

export function pubmedTerm(query: string, filters: SearchFilters): string {
  let term = `(${cleanQuery(query)})`;
  const types = (filters.studyTypes ?? []).map((type) => PUBMED_TYPES[type]).filter(Boolean);
  if (types.length) term += ` AND (${types.join(' OR ')})`;
  if (filters.openAccess) term += ' AND "free full text"[sb]';
  if (filters.excludeRetracted !== false) term += ' NOT "retracted publication"[pt]';
  return term;
}

export function parsePubmedXml(xml: string): FoundPaper[] {
  return xmlAll(xml, 'PubmedArticle').map((article) => {
    const pmid = stripTags(xmlFirst(article, 'PMID') || '');
    const title = stripTags(xmlFirst(article, 'ArticleTitle') || '') || 'Untitled';
    const abstractParts = [...article.matchAll(/<AbstractText(?:\s+[^>]*?Label="([^"]*)")?[^>]*>([\s\S]*?)<\/AbstractText>/g)]
      .map(([, label, body]) => `${label ? `${decodeXml(label)}: ` : ''}${stripTags(body)}`);
    const authors = xmlAll(xmlFirst(article, 'AuthorList') || '', 'Author').map((author) => {
      const collective = xmlFirst(author, 'CollectiveName');
      if (collective) return stripTags(collective);
      return [stripTags(xmlFirst(author, 'ForeName') || ''), stripTags(xmlFirst(author, 'LastName') || '')].filter(Boolean).join(' ');
    }).filter(Boolean);
    const journal = stripTags(xmlFirst(xmlFirst(article, 'Journal') || '', 'Title') || '') || null;
    const pubDate = xmlFirst(article, 'PubDate') || '';
    const year = yearOf(xmlFirst(pubDate, 'Year') || xmlFirst(pubDate, 'MedlineDate'));
    // The article's own ids only: <ReferenceList> repeats an ArticleIdList for every cited paper.
    const pubmedData = (xmlFirst(article, 'PubmedData') || '').replace(/<ReferenceList[\s\S]*<\/ReferenceList>/g, '');
    const ids: Record<string, string> = Object.fromEntries([...(xmlFirst(pubmedData, 'ArticleIdList') || '').matchAll(/<ArticleId IdType="([^"]+)">([^<]+)<\/ArticleId>/g)].map(([, type, value]) => [type, value.trim()]));
    if (!ids.doi) {
      const elocation = article.match(/<ELocationID[^>]*EIdType="doi"[^>]*>([^<]+)<\/ELocationID>/);
      if (elocation) ids.doi = elocation[1].trim();
    }
    const types = xmlAll(xmlFirst(article, 'PublicationTypeList') || '', 'PublicationType').map(stripTags);
    const doi = doiKey(ids.doi);
    const pmcid = ids.pmc ? String(ids.pmc) : null;
    return {
      ...emptyPaper(`PMID:${pmid}`, 'pubmed'),
      title, authors: authors.slice(0, 5).map((name) => ({ name })), extra_author_count: Math.max(0, authors.length - 5), year,
      venue: journal, doi, abstract: abstractParts.join(' ') || null, pmid, pmcid,
      is_oa: Boolean(pmcid), oa_url: pmcid ? `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmcid}/` : null,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      study_type: classifyStudy({ title, labels: types }),
      is_retracted: types.some((type) => /retracted publication/i.test(type)),
      journal: journal ? { name: journal, h_index: null, tier: null } : null,
      type: types.includes('Review') ? 'review' : 'article',
    };
  }).filter((paper) => paper.pmid);
}

export async function searchPubmed(input: ProviderSearch): Promise<FoundPaper[]> {
  if (!cleanQuery(input.query)) return [];
  const search = new URL(`${EUTILS}/esearch.fcgi`);
  search.searchParams.set('db', 'pubmed');
  search.searchParams.set('term', pubmedTerm(input.query, input.filters));
  search.searchParams.set('retmax', String(Math.min(100, input.limit)));
  search.searchParams.set('retmode', 'json');
  search.searchParams.set('sort', input.sort === 'newest' ? 'pub_date' : 'relevance');
  if (input.filters.fromYear || input.filters.toYear) {
    search.searchParams.set('datetype', 'pdat');
    search.searchParams.set('mindate', String(input.filters.fromYear ?? 1800));
    search.searchParams.set('maxdate', String(input.filters.toYear ?? 3000));
  }
  eutilsParams(search);
  const found = await fetchSource(search, { source: 'PubMed' });
  const ids: string[] = found?.esearchresult?.idlist ?? [];
  if (!ids.length) return [];
  const fetchUrl = new URL(`${EUTILS}/efetch.fcgi`);
  fetchUrl.searchParams.set('db', 'pubmed');
  fetchUrl.searchParams.set('id', ids.join(','));
  fetchUrl.searchParams.set('retmode', 'xml');
  eutilsParams(fetchUrl);
  const xml = await fetchSource<string>(fetchUrl, { source: 'PubMed', as: 'text' });
  const byId = new Map(parsePubmedXml(xml || '').map((paper) => [paper.pmid, paper]));
  return ids.map((id) => byId.get(id)).filter((paper): paper is FoundPaper => Boolean(paper));
}

// ------------------------------------------------------------------ Europe PMC

const EUROPE_PMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';

export function europePmcQuery(query: string, filters: SearchFilters, mode: 'medical' | 'preprints'): string {
  let q = `(${cleanQuery(query)})`;
  if (filters.fromYear || filters.toYear) q += ` AND PUB_YEAR:[${filters.fromYear ?? 1800} TO ${filters.toYear ?? 3000}]`;
  if (filters.openAccess) q += ' AND OPEN_ACCESS:y';
  q += mode === 'preprints' ? ' AND SRC:PPR' : ' AND NOT SRC:PPR';
  return q;
}

export function europePmcToFound(item: any): FoundPaper {
  const types: string[] = item?.pubTypeList?.pubType ?? [];
  const doi = doiKey(item?.doi);
  const isPreprint = item?.source === 'PPR';
  const fullText: any[] = item?.fullTextUrlList?.fullTextUrl ?? [];
  const pdf = fullText.find((link) => link?.documentStyle === 'pdf' && /free|open/i.test(String(link?.availability || '')))?.url ?? null;
  const html = fullText.find((link) => /free|open/i.test(String(link?.availability || '')))?.url ?? null;
  const authors: string[] = Array.isArray(item?.authorList?.author)
    ? item.authorList.author.map((a: any) => String(a?.fullName || a?.collectiveName || '')).filter(Boolean)
    : String(item?.authorString || '').split(/,\s*/).map((name) => name.replace(/\.$/, '')).filter(Boolean);
  const venue = item?.journalInfo?.journal?.title || item?.bookOrReportDetails?.publisher || (isPreprint ? item?.publisher || 'Preprint' : null);
  return {
    ...emptyPaper(`EPMC:${item?.source}:${item?.id}`, 'europepmc'),
    title: stripTags(String(item?.title || 'Untitled')),
    authors: authors.slice(0, 5).map((name) => ({ name })), extra_author_count: Math.max(0, authors.length - 5),
    year: yearOf(item?.pubYear), publication_date: item?.firstPublicationDate ?? null,
    venue, doi, abstract: cleanAbstract(item?.abstractText),
    cited_by_count: Number.isFinite(Number(item?.citedByCount)) ? Number(item.citedByCount) : null,
    is_oa: item?.isOpenAccess === 'Y', pdf_url: pdf, oa_url: html,
    pmid: item?.pmid ? String(item.pmid) : null, pmcid: item?.pmcid ? String(item.pmcid) : null,
    url: doiUrl(doi) ?? `https://europepmc.org/article/${item?.source}/${item?.id}`,
    study_type: classifyStudy({ title: item?.title, labels: types }),
    is_preprint: isPreprint,
    is_retracted: types.some((type) => /retracted publication/i.test(type)),
    journal: venue && !isPreprint ? { name: venue, h_index: null, tier: null } : null,
    type: isPreprint ? 'preprint' : types.some((type) => /review/i.test(type)) ? 'review' : 'article',
  };
}

export async function searchEuropePmc(input: ProviderSearch, mode: 'medical' | 'preprints'): Promise<FoundPaper[]> {
  if (!cleanQuery(input.query)) return [];
  const url = new URL(`${EUROPE_PMC}/search`);
  url.searchParams.set('query', europePmcQuery(input.query, input.filters, mode));
  url.searchParams.set('format', 'json');
  url.searchParams.set('resultType', 'core');
  url.searchParams.set('pageSize', String(Math.min(100, input.limit)));
  if (input.sort === 'cited') url.searchParams.set('sort', 'CITED desc');
  if (input.sort === 'newest') url.searchParams.set('sort', 'P_PDATE_D desc');
  const data = await fetchSource(url, { source: 'Europe PMC' });
  return (data?.resultList?.result ?? []).map(europePmcToFound);
}

export type FullTextSection = { heading: string; paragraphs: string[] };

/** JATS XML from Europe PMC to titled sections of plain paragraphs. Pure, for tests. */
export function parseJatsSections(xml: string): FullTextSection[] {
  const body = xmlFirst(xml, 'body') ?? '';
  const sections: FullTextSection[] = [];
  const secPattern = /<sec\b[^>]*>([\s\S]*?)<\/sec>/g;
  // Top-level and nested sections are flattened in document order; each keeps its own title.
  const seen = new Set<string>();
  for (let match = secPattern.exec(body); match; match = secPattern.exec(body)) {
    const inner = match[1];
    const heading = stripTags(xmlFirst(inner, 'title') ?? '') || 'Section';
    const paragraphs = xmlAll(inner.replace(/<sec\b[\s\S]*<\/sec>/g, ''), 'p').map(stripTags).filter((p) => p.length > 30 && !seen.has(p));
    paragraphs.forEach((p) => seen.add(p));
    if (paragraphs.length) sections.push({ heading, paragraphs });
  }
  if (!sections.length) {
    const paragraphs = xmlAll(body, 'p').map(stripTags).filter((p) => p.length > 30);
    if (paragraphs.length) sections.push({ heading: 'Body', paragraphs });
  }
  return sections;
}

/** Legal open-access full text for a PMC article (Europe PMC OA subset), or null when not available. */
export async function europePmcFullText(pmcid: string): Promise<FullTextSection[] | null> {
  const id = String(pmcid).toUpperCase();
  if (!/^PMC\d+$/.test(id)) return null;
  const xml = await fetchSource<string>(`${EUROPE_PMC}/${id}/fullTextXML`, { source: 'Europe PMC', as: 'text', timeoutMs: 20_000 });
  if (!xml) return null;
  const sections = parseJatsSections(xml);
  return sections.length ? sections : null;
}

// ------------------------------------------------------------------ arXiv

export function parseArxivAtom(xml: string): FoundPaper[] {
  return xmlAll(xml, 'entry').map((entry) => {
    const absUrl = stripTags(xmlFirst(entry, 'id') || '');
    const arxivId = absUrl.match(/abs\/(.+?)(v\d+)?$/)?.[1] ?? null;
    const authors = xmlAll(entry, 'author').map((author) => stripTags(xmlFirst(author, 'name') || '')).filter(Boolean);
    const pdf = entry.match(/<link[^>]*title="pdf"[^>]*href="([^"]+)"/)?.[1] ?? entry.match(/<link[^>]*href="([^"]+)"[^>]*title="pdf"/)?.[1] ?? null;
    const doi = doiKey(stripTags(xmlFirst(entry, 'arxiv:doi') || ''));
    const journalRef = stripTags(xmlFirst(entry, 'arxiv:journal_ref') || '') || null;
    const title = stripTags(xmlFirst(entry, 'title') || '') || 'Untitled';
    return {
      ...emptyPaper(`arXiv:${arxivId}`, 'arxiv'),
      title, authors: authors.slice(0, 5).map((name) => ({ name })), extra_author_count: Math.max(0, authors.length - 5),
      year: yearOf(xmlFirst(entry, 'published')), publication_date: (xmlFirst(entry, 'published') || '').slice(0, 10) || null,
      venue: journalRef ?? 'arXiv', doi, abstract: stripTags(xmlFirst(entry, 'summary') || '') || null,
      is_oa: true, pdf_url: pdf, oa_url: absUrl || null, arxiv_id: arxivId, url: absUrl || null,
      study_type: classifyStudy({ title }), is_preprint: !journalRef, type: 'preprint',
    } satisfies FoundPaper;
  }).filter((paper) => paper.arxiv_id);
}

export async function searchArxiv(input: ProviderSearch): Promise<FoundPaper[]> {
  const words = cleanQuery(input.query).replace(/"/g, '').split(/\s+/).filter((word) => word.length > 1).slice(0, 8);
  if (!words.length) return [];
  const url = new URL('https://export.arxiv.org/api/query');
  url.searchParams.set('search_query', words.map((word) => `all:${word}`).join(' AND '));
  url.searchParams.set('max_results', String(Math.min(50, input.limit)));
  url.searchParams.set('sortBy', input.sort === 'newest' ? 'submittedDate' : 'relevance');
  const xml = await fetchSource<string>(url, { source: 'arXiv', as: 'text', pace: { key: 'arxiv', ms: 3000, maxWaitMs: 30_000 } });
  return parseArxivAtom(xml || '');
}

// ------------------------------------------------------------------ Crossref and Unpaywall

const mailto = () => (config.contactEmail ? `mailto=${encodeURIComponent(config.contactEmail)}` : '');

export type CrossrefRecord = { doi: string; title: string | null; authors: string[]; year: number | null; container: string | null; type: string | null; abstract: string | null };

export async function crossrefWork(doi: string): Promise<CrossrefRecord | null> {
  const clean = doiKey(doi);
  if (!clean) return null;
  const data = await fetchSource(`https://api.crossref.org/works/${encodeURIComponent(clean)}?${mailto()}`, { source: 'Crossref' });
  if (data === null) return null;
  const work = data?.message;
  if (!work || typeof work !== 'object' || Array.isArray(work)) throw new SourceError('Crossref', 'Crossref returned an incomplete DOI record.');
  return {
    doi: clean,
    title: Array.isArray(work.title) ? stripTags(work.title[0] ?? '') || null : null,
    authors: (work.author ?? []).map((a: any) => [a.given, a.family].filter(Boolean).join(' ') || a.name).filter(Boolean),
    year: work.issued?.['date-parts']?.[0]?.[0] ?? null,
    container: Array.isArray(work['container-title']) ? work['container-title'][0] ?? null : null,
    type: work.type ?? null,
    abstract: cleanAbstract(work.abstract),
  };
}

export type UpdateNotice = { doi: string; type: string; date: string | null; source: string | null };

/** Retractions, corrections and expressions of concern recorded against a DOI. */
export async function crossrefUpdates(doi: string): Promise<UpdateNotice[]> {
  const clean = doiKey(doi);
  if (!clean) return [];
  const data = await fetchSource(`https://api.crossref.org/works?filter=updates:${encodeURIComponent(clean)}&rows=20&${mailto()}`, { source: 'Crossref' });
  if (data === null) return [];
  if (!Array.isArray(data?.message?.items)) throw new SourceError('Crossref', 'Crossref returned an incomplete notice response.');
  const notices: UpdateNotice[] = [];
  for (const item of data.message.items) {
    for (const update of item?.['update-to'] ?? []) {
      if (doiKey(update?.DOI) !== clean) continue;
      notices.push({ doi: String(item.DOI), type: String(update.type || 'update'), date: update.updated?.['date-time']?.slice(0, 10) ?? null, source: update.source ?? null });
    }
  }
  return notices;
}

// Crossref search. Free, no key; CONTACT_EMAIL puts requests in Crossref's faster "polite" pool.
// Records often lack abstracts, but new papers appear here days before other indexes.

const CROSSREF_SELECT = 'DOI,title,author,abstract,container-title,issued,published,type,is-referenced-by-count,URL,link,license';
const CROSSREF_TYPES = ['journal-article', 'proceedings-article', 'posted-content', 'book-chapter', 'book', 'monograph', 'report', 'dissertation'];
const CROSSREF_PACE = { key: 'crossref', ms: 250, maxWaitMs: 20_000 };

const crossrefDate = (work: any): string | null => {
  const parts: number[] | undefined = (work?.published ?? work?.issued)?.['date-parts']?.[0];
  if (!parts?.[0]) return null;
  return [parts[0], parts[1], parts[2]].filter(Boolean).map((n, i) => (i ? String(n).padStart(2, '0') : String(n))).join('-');
};

export function crossrefToFound(work: any): FoundPaper {
  const doi = doiKey(work?.DOI);
  const title = stripTags(Array.isArray(work?.title) ? work.title[0] ?? '' : String(work?.title ?? '')) || 'Untitled';
  const authors: string[] = (Array.isArray(work?.author) ? work.author : [])
    .map((a: any) => [a?.given, a?.family].filter(Boolean).join(' ') || a?.name)
    .filter(Boolean);
  const venue = Array.isArray(work?.['container-title']) ? stripTags(String(work['container-title'][0] ?? '')) || null : null;
  const date = crossrefDate(work);
  const open = (Array.isArray(work?.license) ? work.license : []).some((l: any) => /creativecommons\.org/i.test(String(l?.URL)));
  const pdf = open ? (work?.link ?? []).find((l: any) => l?.['content-type'] === 'application/pdf')?.URL ?? null : null;
  const preprint = work?.type === 'posted-content';
  return {
    ...emptyPaper(`crossref:${doi}`, 'crossref'),
    title,
    authors: authors.slice(0, 5).map((name) => ({ name })),
    extra_author_count: Math.max(0, authors.length - 5),
    year: date ? Number(date.slice(0, 4)) : null,
    publication_date: date && date.length === 10 ? date : null,
    venue,
    doi,
    abstract: cleanAbstract(work?.abstract),
    cited_by_count: Number.isFinite(work?.['is-referenced-by-count']) ? work['is-referenced-by-count'] : null,
    is_oa: open,
    oa_url: open ? doiUrl(doi) : null,
    pdf_url: pdf,
    type: work?.type ?? null,
    url: doiUrl(doi) ?? work?.URL ?? null,
    study_type: classifyStudy({ title }),
    is_preprint: preprint,
    journal: venue ? { name: venue, h_index: null, tier: null } : null,
  };
}

export async function searchCrossref(input: ProviderSearch): Promise<FoundPaper[]> {
  const query = cleanQuery(input.query).replace(/"/g, '');
  if (!query) return [];
  const url = new URL('https://api.crossref.org/works');
  url.searchParams.set('query.bibliographic', query);
  url.searchParams.set('rows', String(Math.min(50, input.limit)));
  url.searchParams.set('select', CROSSREF_SELECT);
  const filter = CROSSREF_TYPES.map((t) => `type:${t}`);
  if (input.filters.fromYear) filter.push(`from-pub-date:${input.filters.fromYear}`);
  if (input.filters.toYear) filter.push(`until-pub-date:${input.filters.toYear}`);
  url.searchParams.set('filter', filter.join(','));
  // Always relevance order: Crossref's date and citation sorts drop relevance and return off-topic
  // (sometimes misdated) records. sortPapers orders the merged list afterwards.
  if (config.contactEmail) url.searchParams.set('mailto', config.contactEmail);
  const data = await fetchSource(url, { source: 'Crossref', pace: CROSSREF_PACE });
  return (Array.isArray(data?.message?.items) ? data.message.items : []).filter((w: any) => w?.DOI).map(crossrefToFound);
}

// ------------------------------------------------------------------ OpenReview
// Free, no key. Machine-learning conference submissions (ICLR, NeurIPS, ICML, ACL workshops...) with
// full abstracts, plus DBLP records OpenReview imports. Submissions not (yet) accepted count as preprints.

const OPENREVIEW = 'https://api2.openreview.net';
const OPENREVIEW_PACE = { key: 'openreview', ms: 1000, maxWaitMs: 20_000 };
/** API v2 wraps every field as { value }; older notes do not. */
const orValue = (field: unknown): any => (field && typeof field === 'object' && 'value' in field ? (field as { value: unknown }).value : field);

export function openReviewToFound(note: any): FoundPaper | null {
  const c = note?.content ?? {};
  const title = stripTags(String(orValue(c.title) ?? ''));
  const venue = stripTags(String(orValue(c.venue) ?? ''));
  const venueId = String(orValue(c.venueid) ?? '');
  if (!note?.id || !title || /withdrawn|desk.?reject/i.test(`${venue} ${venueId}`)) return null;
  const authors: string[] = (Array.isArray(orValue(c.authors)) ? orValue(c.authors) : []).map(String).filter(Boolean);
  const pdfField = String(orValue(c.pdf) ?? '');
  const hosted = pdfField.startsWith('/pdf');
  const imported = venueId.startsWith('dblp.org');
  const time = Number(note.pdate ?? note.odate ?? note.cdate);
  const date = Number.isFinite(time) && time > 0 ? new Date(time).toISOString().slice(0, 10) : null;
  const keywords = orValue(c.keywords);
  const forum = String(note.forum || note.id);
  // "CoRR" is DBLP's name for arXiv.
  const preprint = !venue || /^(submitted to|corr\b)|under review|rejected/i.test(venue) || venueId.includes('/Submission') || /^dblp\.org\/journals\/corr\b/i.test(venueId);
  return {
    ...emptyPaper(`openreview:${note.id}`, 'openreview'),
    title,
    authors: authors.slice(0, 5).map((name) => ({ name })),
    extra_author_count: Math.max(0, authors.length - 5),
    year: date ? Number(date.slice(0, 4)) : null,
    // Imported DBLP records only carry the year (stored as 1 January).
    publication_date: imported ? null : date,
    venue: venue || 'OpenReview',
    abstract: cleanAbstract(orValue(c.abstract)),
    is_oa: hosted,
    pdf_url: hosted ? `https://openreview.net${pdfField}` : null,
    oa_url: imported ? null : `https://openreview.net/forum?id=${forum}`,
    keywords: Array.isArray(keywords) ? keywords.map(String).slice(0, 10) : undefined,
    url: imported ? (pdfField.startsWith('http') ? pdfField : null) ?? `https://openreview.net/forum?id=${forum}` : `https://openreview.net/forum?id=${forum}`,
    type: preprint ? 'preprint' : imported ? 'article' : 'proceedings-article',
    study_type: classifyStudy({ title }),
    is_preprint: preprint,
    journal: venue && !preprint ? { name: venue, h_index: null, tier: null } : null,
  };
}

export async function searchOpenReview(input: ProviderSearch): Promise<FoundPaper[]> {
  const query = cleanQuery(input.query).replace(/"/g, '');
  if (!query) return [];
  const url = new URL(`${OPENREVIEW}/notes/search`);
  url.searchParams.set('term', query);
  url.searchParams.set('type', 'terms');
  url.searchParams.set('content', 'all');
  url.searchParams.set('source', 'forum');
  url.searchParams.set('limit', String(Math.min(50, input.limit)));
  const data = await fetchSource(url, { source: 'OpenReview', pace: OPENREVIEW_PACE });
  return (Array.isArray(data?.notes) ? data.notes : []).map(openReviewToFound).filter((p: FoundPaper | null): p is FoundPaper => p !== null);
}

/** The legal open-access copy of a DOI (Unpaywall), or null. Needs CONTACT_EMAIL. */
export async function unpaywall(doi: string): Promise<{ url: string; pdf: string | null; version: string | null; license: string | null } | null> {
  const clean = doiKey(doi);
  if (!clean || !config.contactEmail) return null;
  const data = await fetchSource(`https://api.unpaywall.org/v2/${encodeURIComponent(clean)}?email=${encodeURIComponent(config.contactEmail)}`, { source: 'Unpaywall' });
  const best = data?.best_oa_location;
  if (!best?.url) return null;
  return { url: best.url, pdf: best.url_for_pdf ?? null, version: best.version ?? null, license: best.license ?? null };
}
