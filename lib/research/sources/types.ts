/**
 * What every scholarly source returns: one paper shape, whatever the service, so results from
 * OpenAlex, PubMed, Europe PMC, arXiv and Semantic Scholar can be merged, filtered and cited together.
 */

export const SOURCE_GROUPS = ['papers', 'medical', 'preprints'] as const;
export type SourceGroup = (typeof SOURCE_GROUPS)[number];

export type ProviderId = 'openalex' | 'semantic_scholar' | 'pubmed' | 'europepmc' | 'arxiv' | 'crossref' | 'openreview' | 'upload';

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  openalex: 'OpenAlex', semantic_scholar: 'Semantic Scholar', pubmed: 'PubMed', europepmc: 'Europe PMC', arxiv: 'arXiv', crossref: 'Crossref', openreview: 'OpenReview', upload: 'Your upload',
};

export const STUDY_TYPES = [
  'meta-analysis', 'systematic-review', 'rct', 'clinical-trial', 'cohort', 'case-control', 'cross-sectional',
  'qualitative', 'case-report', 'review', 'experiment', 'other',
] as const;
export type StudyType = (typeof STUDY_TYPES)[number];

export const STUDY_TYPE_LABELS: Record<StudyType, string> = {
  'meta-analysis': 'Meta-analysis', 'systematic-review': 'Systematic review', rct: 'Randomized controlled trial',
  'clinical-trial': 'Clinical trial', cohort: 'Cohort study', 'case-control': 'Case-control study',
  'cross-sectional': 'Cross-sectional study', qualitative: 'Qualitative study', 'case-report': 'Case report',
  review: 'Review', experiment: 'Experiment', other: 'Other',
};

export type JournalTier = 'top' | 'high' | 'medium' | 'low';
export const JOURNAL_TIER_ORDER: JournalTier[] = ['top', 'high', 'medium', 'low'];

export type FoundPaper = {
  id: string;
  title: string;
  authors: { name: string; id?: string; institution?: string | null }[];
  extra_author_count?: number;
  year: number | null;
  publication_date?: string | null;
  venue: string | null;
  doi: string | null;
  abstract: string | null;
  cited_by_count: number | null;
  is_oa: boolean;
  oa_url: string | null;
  pdf_url: string | null;
  type: string | null;
  is_retracted?: boolean;
  /** Every service that returned it. */
  providers: ProviderId[];
  pmid: string | null;
  pmcid: string | null;
  arxiv_id: string | null;
  /** S2 paper id when known (for citation expansion). */
  s2_id?: string | null;
  /** OpenAlex work id (W...) when known (for citation expansion and reference links). */
  openalex_id?: string | null;
  /** Subject keywords from the source (OpenAlex keywords, else concepts). */
  keywords?: string[];
  /** Broad subject fields (OpenAlex primary topic field, Semantic Scholar fields of study). */
  fields?: string[];
  /** OpenAlex ids of the works this paper cites; undefined when the source does not say. */
  references?: string[];
  url: string | null;
  study_type: StudyType | null;
  is_preprint: boolean;
  journal: { name: string | null; h_index: number | null; tier: JournalTier | null; source_id?: string } | null;
  tldr: string | null;
  score?: number;
};

export type SearchFilters = {
  fromYear?: number;
  toYear?: number;
  studyTypes?: StudyType[];
  openAccess?: boolean;
  minCitations?: number;
  journalTier?: JournalTier;
  /** Default true: retracted papers are left out. */
  excludeRetracted?: boolean;
  excludePreprints?: boolean;
};

export type SearchSort = 'relevance' | 'cited' | 'newest';

export type SearchInput = {
  query: string;
  groups: SourceGroup[];
  filters?: SearchFilters;
  limit?: number;
  sort?: SearchSort;
};

export type ProviderRun = { provider: ProviderId; count: number; status: 'ok' | 'failed'; error?: string };

export type SearchOutput = {
  papers: FoundPaper[];
  /** One entry per service asked, including failures (never hidden). */
  runs: ProviderRun[];
};

export function emptyPaper(id: string, provider: ProviderId): FoundPaper {
  return {
    id, title: 'Untitled', authors: [], year: null, venue: null, doi: null, abstract: null, cited_by_count: null, is_oa: false,
    oa_url: null, pdf_url: null, type: null, providers: [provider], pmid: null, pmcid: null, arxiv_id: null, url: null,
    study_type: null, is_preprint: false, journal: null, tldr: null, is_retracted: false, publication_date: null,
  };
}
