/** Browser-side fetch helper: JSON in, JSON out, the server's `{ error }` message on failure. */
export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const response = await fetch(path, {
    ...rest,
    headers: json !== undefined ? { 'Content-Type': 'application/json', ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (response.status === 401 && typeof window !== 'undefined') {
    // A plain helper has no router; a full navigation to the sign-in page is intended here.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.');

/** Shapes the API returns (kept loose on purpose; the server owns validation). */
export type ProjectSummary = {
  id: string;
  title: string;
  topic: string;
  mode: 'discover' | 'validate';
  statement: string | null;
  groups: string[];
  from_year: number | null;
  to_year: number | null;
  scope: { facets: string[]; queries: string[]; plannedBy: string } | null;
  created_at: string;
  updated_at: string;
  papers?: number;
  included?: number;
  gaps?: number;
};
export type Run = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  stage: string | null;
  ai: boolean;
  log: { at: string; message: string }[];
  error: string | null;
  created_at: string;
  finished_at: string | null;
};
export type Paper = {
  id: string;
  title: string;
  authors: { name: string }[];
  year: number | null;
  venue: string | null;
  doi: string | null;
  abstract: string | null;
  has_full_text: boolean;
  url: string | null;
  study_type: string | null;
  is_preprint: boolean;
  cited_by: number | null;
  providers: string[];
  source: string;
  status: 'pending' | 'included' | 'excluded';
  screen_reason: string | null;
  relevance: number | null;
};
export type Cell = { paper_id: string; column_key: string; value: string | null; quote: string | null; status: string; origin: string; basis: string; edited: boolean };
export type Gap = {
  id: string;
  title: string;
  statement: string;
  origin: string;
  types: string[];
  known: string | null;
  unresolved: string | null;
  why_matters: string | null;
  blocks: string | null;
  boundaries: string | null;
  basis: string | null;
  checks: string[];
  status: 'candidate' | 'provisional' | 'supported' | 'partially_addressed' | 'addressed' | 'rejected';
  saved: boolean;
  described_by: string;
  check_result: {
    verdict: string;
    searched: { query: string; found: number; status: string }[];
    found: { id: string; title: string; year: number | null; url: string }[];
    quotes: { id: string; quote: string }[];
    note: string;
  } | null;
  checked_at: string | null;
  notes: string | null;
  evidence_count?: number;
};
export type Evidence = {
  id: string;
  paper_id: string;
  quote: string | null;
  basis: string;
  note: string | null;
  paper_title: string;
  paper_year: number | null;
  paper_authors: { name: string }[];
  paper_doi: string | null;
  paper_url: string | null;
};

export const SOURCE_GROUPS = [
  { id: 'papers', label: 'All disciplines', detail: 'OpenAlex, Semantic Scholar, Crossref' },
  { id: 'medical', label: 'Biomedical', detail: 'PubMed, Europe PMC' },
  { id: 'preprints', label: 'Preprints', detail: 'arXiv, Europe PMC preprints, OpenReview' },
] as const;

export const authorLine = (authors: { name: string }[]) =>
  authors.length === 0 ? 'Unknown authors' : authors.length > 3 ? `${authors.slice(0, 3).map((a) => a.name).join(', ')} et al.` : authors.map((a) => a.name).join(', ');
