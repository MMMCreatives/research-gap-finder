import 'server-only';
import { mergeKeys, type FoundPaper } from '@/lib/research/sources';
import type { CellResult } from '@/lib/research/extraction';
import type { GapCheck } from '@/lib/research/gapAnalysis';
import { json, one, query } from './db';

/* ---------- Types (row shapes the API returns) ---------- */

export type Mode = 'discover' | 'validate';
export type PaperSource = 'search' | 'doi' | 'bibtex' | 'ris' | 'pdf';
export type PaperStatus = 'pending' | 'included' | 'excluded';
export type GapStatus = 'candidate' | 'provisional' | 'supported' | 'partially_addressed' | 'addressed' | 'rejected';

export type Scope = {
  facets: string[];
  queries: string[];
  inclusion: string[];
  exclusion: string[];
  plannedBy: 'ai' | 'rules';
};

export type Project = {
  id: string;
  title: string;
  topic: string;
  mode: Mode;
  statement: string | null;
  groups: string[];
  from_year: number | null;
  to_year: number | null;
  scope: Scope | null;
  created_at: string;
  updated_at: string;
};
export type ProjectSummary = Project & { papers: number; included: number; gaps: number };

export type Paper = {
  id: string;
  project_id: string;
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
  is_retracted: boolean;
  fields: string[];
  cited_by: number | null;
  providers: string[];
  source: PaperSource;
  status: PaperStatus;
  screen_reason: string | null;
  relevance: number | null;
  created_at: string;
};

export type Cell = {
  paper_id: string;
  column_key: string;
  value: string | null;
  quote: string | null;
  status: string;
  origin: string;
  basis: string;
  edited: boolean;
};

export type Gap = {
  id: string;
  project_id: string;
  title: string;
  statement: string;
  origin: string;
  types: string[];
  conditions: string[];
  known: string | null;
  unresolved: string | null;
  why_matters: string | null;
  blocks: string | null;
  boundaries: string | null;
  basis: string | null;
  checks: string[];
  status: GapStatus;
  saved: boolean;
  described_by: string;
  check_result: StoredCheck | null;
  checked_at: string | null;
  notes: string | null;
  created_at: string;
};
export type StoredCheck = {
  verdict: GapCheck['verdict'] | 'not_judged';
  searched: { query: string; found: number; status: 'ok' | 'failed' }[];
  found: { id: string; title: string; year: number | null; url: string }[];
  quotes: { id: string; quote: string }[];
  note: string;
};
export type Evidence = {
  id: string;
  gap_id: string;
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

export type Run = {
  id: string;
  project_id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  stage: string | null;
  ai: boolean;
  log: { at: string; message: string }[];
  error: string | null;
  created_at: string;
  finished_at: string | null;
};

/* ---------- Projects ---------- */

export function listProjects() {
  return query<ProjectSummary>(`
    SELECT p.*,
      (SELECT count(*)::int FROM papers WHERE project_id = p.id) AS papers,
      (SELECT count(*)::int FROM papers WHERE project_id = p.id AND status = 'included') AS included,
      (SELECT count(*)::int FROM gaps WHERE project_id = p.id) AS gaps
    FROM projects p ORDER BY p.updated_at DESC`);
}

export const getProject = (id: string) => one<Project>('SELECT * FROM projects WHERE id = $1', [id]);

export function createProject(input: {
  title: string;
  topic: string;
  mode: Mode;
  statement?: string | null;
  groups: string[];
  from_year?: number | null;
  to_year?: number | null;
}) {
  return one<Project>(
    `INSERT INTO projects (title, topic, mode, statement, groups, from_year, to_year)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [input.title, input.topic, input.mode, input.statement ?? null, input.groups, input.from_year ?? null, input.to_year ?? null],
  ) as Promise<Project>;
}

export const setScope = (id: string, scope: Scope) =>
  query('UPDATE projects SET scope = $2::jsonb, updated_at = now() WHERE id = $1', [id, json(scope)]);

export const touchProject = (id: string) => query('UPDATE projects SET updated_at = now() WHERE id = $1', [id]);

export const deleteProject = (id: string) => query('DELETE FROM projects WHERE id = $1', [id]);

/* ---------- Papers ---------- */

const PAPER_COLUMNS = `id, project_id, title, authors, year, venue, doi, abstract, (full_text IS NOT NULL) AS has_full_text,
  url, study_type, is_preprint, is_retracted, fields, cited_by, providers, source, status, screen_reason, relevance, created_at`;

/** Adds a paper, or returns the existing record with the same DOI, PubMed id, arXiv id or title. */
export async function upsertPaper(
  projectId: string,
  found: FoundPaper,
  source: PaperSource,
  fullText: string | null = null,
): Promise<{ paper: Paper; created: boolean }> {
  const keys = mergeKeys(found);
  if (!keys.length) keys.push(`id:${found.id}`);
  const existing = await one<Paper>(
    `SELECT ${PAPER_COLUMNS} FROM papers WHERE project_id = $1 AND match_keys && $2::text[] LIMIT 1`,
    [projectId, keys],
  );
  if (existing) {
    // A later route may bring what the first lacked: an abstract, full text or a DOI.
    if ((!existing.abstract && found.abstract) || fullText || (!existing.doi && found.doi)) {
      await query(
        `UPDATE papers SET abstract = COALESCE(abstract, $2), full_text = COALESCE($3, full_text), doi = COALESCE(doi, $4),
           match_keys = ARRAY(SELECT DISTINCT unnest(match_keys || $5::text[])) WHERE id = $1`,
        [existing.id, found.abstract, fullText, found.doi, keys],
      );
    }
    return { paper: (await getPaper(existing.id))!, created: false };
  }
  const paper = await one<Paper>(
    `INSERT INTO papers (project_id, dedupe_key, match_keys, title, authors, year, venue, doi, abstract, full_text, url,
       study_type, is_preprint, is_retracted, fields, cited_by, providers, source)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     ON CONFLICT (project_id, dedupe_key) DO NOTHING
     RETURNING ${PAPER_COLUMNS}`,
    [
      projectId,
      keys[0],
      keys,
      found.title.slice(0, 1000),
      json(found.authors.slice(0, 50).map((a) => ({ name: a.name }))),
      found.year,
      found.venue,
      found.doi,
      found.abstract,
      fullText,
      found.url ?? (found.doi ? `https://doi.org/${found.doi}` : null),
      found.study_type,
      found.is_preprint,
      Boolean(found.is_retracted),
      found.fields ?? [],
      found.cited_by_count,
      found.providers,
      source,
    ],
  );
  if (paper) return { paper, created: true };
  // Lost a race with an identical insert.
  return { paper: (await one<Paper>(`SELECT ${PAPER_COLUMNS} FROM papers WHERE project_id = $1 AND dedupe_key = $2`, [projectId, keys[0]]))!, created: false };
}

export const getPaper = (id: string) => one<Paper>(`SELECT ${PAPER_COLUMNS} FROM papers WHERE id = $1`, [id]);

export function listPapers(projectId: string, status?: PaperStatus) {
  return status
    ? query<Paper>(`SELECT ${PAPER_COLUMNS} FROM papers WHERE project_id = $1 AND status = $2 ORDER BY relevance DESC NULLS LAST, created_at`, [projectId, status])
    : query<Paper>(`SELECT ${PAPER_COLUMNS} FROM papers WHERE project_id = $1 ORDER BY relevance DESC NULLS LAST, created_at`, [projectId]);
}

/** Text the engine reads: full text from an uploaded PDF when present, else the abstract. */
export async function readableText(paperId: string): Promise<{ text: string; basis: 'abstract' | 'full_text' }> {
  const row = await one<{ abstract: string | null; full_text: string | null }>('SELECT abstract, full_text FROM papers WHERE id = $1', [paperId]);
  if (row?.full_text?.trim()) return { text: row.full_text.slice(0, 40_000), basis: 'full_text' };
  return { text: row?.abstract ?? '', basis: 'abstract' };
}

export const setPaperStatus = (id: string, status: PaperStatus, reason: string | null, relevance?: number | null) =>
  query('UPDATE papers SET status = $2, screen_reason = $3, relevance = COALESCE($4, relevance) WHERE id = $1', [id, status, reason, relevance ?? null]);

export const deletePaper = (id: string) => query('DELETE FROM papers WHERE id = $1', [id]);

/** "Smith 2021" style reference used in gap statements. */
export function refOf(paper: Pick<Paper, 'authors' | 'year' | 'title'>) {
  const last = paper.authors[0]?.name.split(/[\s,]+/).filter(Boolean).at(-1);
  const who = last ? (paper.authors.length > 2 ? `${last} et al.` : paper.authors.length === 2 ? `${last} and ${paper.authors[1].name.split(/\s+/).at(-1)}` : last) : paper.title.slice(0, 40);
  return `${who} ${paper.year ?? 'n.d.'}`;
}

/* ---------- Matrix cells ---------- */

export async function saveCells(paperId: string, cells: CellResult[], basis: 'abstract' | 'full_text') {
  for (const cell of cells) {
    // A user's edit is never overwritten by a later extraction.
    await query(
      `INSERT INTO cells (paper_id, column_key, value, quote, status, origin, basis)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (paper_id, column_key) DO UPDATE
         SET value = EXCLUDED.value, quote = EXCLUDED.quote, status = EXCLUDED.status, origin = EXCLUDED.origin,
             basis = EXCLUDED.basis, updated_at = now()
         WHERE cells.edited = false`,
      [paperId, cell.key, cell.value, cell.quote, cell.status, cell.origin, basis],
    );
  }
}

export const listCells = (projectId: string) =>
  query<Cell>(
    `SELECT c.paper_id, c.column_key, c.value, c.quote, c.status, c.origin, c.basis, c.edited
     FROM cells c JOIN papers p ON p.id = c.paper_id WHERE p.project_id = $1`,
    [projectId],
  );

export const pendingExtraction = (projectId: string, limit: number) =>
  query<Paper>(
    `SELECT ${PAPER_COLUMNS} FROM papers p WHERE project_id = $1 AND status = 'included'
       AND NOT EXISTS (SELECT 1 FROM cells c WHERE c.paper_id = p.id)
     ORDER BY relevance DESC NULLS LAST, created_at LIMIT $2`,
    [projectId, limit],
  );

export const editCell = (paperId: string, key: string, value: string | null) =>
  query(
    `INSERT INTO cells (paper_id, column_key, value, quote, status, origin, basis, edited)
     VALUES ($1, $2, $3, NULL, $4, 'user', 'user', true)
     ON CONFLICT (paper_id, column_key) DO UPDATE SET value = $3, status = $4, origin = 'user', edited = true, updated_at = now()`,
    [paperId, key, value, value ? 'done' : 'not_reported'],
  );

/* ---------- Gaps ---------- */

export type NewGap = Omit<Gap, 'id' | 'project_id' | 'status' | 'saved' | 'check_result' | 'checked_at' | 'notes' | 'created_at'> & {
  basis_key: string;
};

export async function createGap(projectId: string, gap: NewGap) {
  return one<Gap>(
    `INSERT INTO gaps (project_id, basis_key, title, statement, origin, types, conditions, known, unresolved, why_matters,
       blocks, boundaries, basis, checks, described_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     ON CONFLICT (project_id, basis_key) DO NOTHING RETURNING *`,
    [
      projectId,
      gap.basis_key,
      gap.title,
      gap.statement,
      gap.origin,
      gap.types,
      gap.conditions,
      gap.known,
      gap.unresolved,
      gap.why_matters,
      gap.blocks,
      gap.boundaries,
      gap.basis,
      gap.checks,
      gap.described_by,
    ],
  );
}

export const listGaps = (projectId: string) =>
  query<Gap & { evidence_count: number }>(
    `SELECT g.*, (SELECT count(*)::int FROM gap_evidence WHERE gap_id = g.id) AS evidence_count
     FROM gaps g WHERE project_id = $1 ORDER BY saved DESC, created_at`,
    [projectId],
  );

export const gapKeys = async (projectId: string) =>
  new Set((await query<{ basis_key: string }>('SELECT basis_key FROM gaps WHERE project_id = $1', [projectId])).map((r) => r.basis_key));

export const getGap = (id: string) => one<Gap>('SELECT * FROM gaps WHERE id = $1', [id]);

export function updateGap(id: string, patch: { status?: GapStatus; saved?: boolean; notes?: string | null }) {
  return one<Gap>(
    `UPDATE gaps SET status = COALESCE($2, status), saved = COALESCE($3, saved),
       notes = CASE WHEN $4::boolean THEN $5 ELSE notes END
     WHERE id = $1 RETURNING *`,
    [id, patch.status ?? null, patch.saved ?? null, patch.notes !== undefined, patch.notes ?? null],
  );
}

export const saveCheck = (id: string, check: StoredCheck, status: GapStatus) =>
  query('UPDATE gaps SET check_result = $2::jsonb, checked_at = now(), status = $3 WHERE id = $1', [id, json(check), status]);

export const deleteGap = (id: string) => query('DELETE FROM gaps WHERE id = $1', [id]);

export const addEvidence = (gapId: string, e: { paper_id: string; quote: string | null; basis: string; note: string | null }) =>
  query(
    `INSERT INTO gap_evidence (gap_id, paper_id, quote, basis, note) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (gap_id, paper_id) DO NOTHING`,
    [gapId, e.paper_id, e.quote, e.basis, e.note],
  );

export const listEvidence = (gapId: string) =>
  query<Evidence>(
    `SELECT e.*, p.title AS paper_title, p.year AS paper_year, p.authors AS paper_authors, p.doi AS paper_doi, p.url AS paper_url
     FROM gap_evidence e JOIN papers p ON p.id = e.paper_id WHERE e.gap_id = $1 ORDER BY p.year DESC NULLS LAST`,
    [gapId],
  );

/* ---------- Runs ---------- */

/** A run left "running" by a restarted server is closed as failed instead of blocking new runs. */
const STALE = `UPDATE runs SET status = 'failed', error = 'The server stopped during this run. Start it again.', finished_at = now()
  WHERE status IN ('queued', 'running') AND created_at < now() - interval '30 minutes'`;

export async function activeRun(projectId: string) {
  await query(STALE);
  return one<Run>(`SELECT * FROM runs WHERE project_id = $1 AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1`, [projectId]);
}

export async function latestRun(projectId: string) {
  await query(STALE);
  return one<Run>('SELECT * FROM runs WHERE project_id = $1 ORDER BY created_at DESC LIMIT 1', [projectId]);
}

export const createRun = (projectId: string, ai: boolean) =>
  one<Run>('INSERT INTO runs (project_id, ai) VALUES ($1, $2) RETURNING *', [projectId, ai]) as Promise<Run>;

export const getRun = (id: string) => one<Run>('SELECT * FROM runs WHERE id = $1', [id]);

export const runStage = (id: string, stage: string, message: string) =>
  query(
    `UPDATE runs SET status = 'running', stage = $2, log = log || $3::jsonb WHERE id = $1`,
    [id, stage, json([{ at: new Date().toISOString(), message }])],
  );

export const runLog = (id: string, message: string) =>
  query('UPDATE runs SET log = log || $2::jsonb WHERE id = $1', [id, json([{ at: new Date().toISOString(), message }])]);

export const finishRun = (id: string, error: string | null) =>
  query(`UPDATE runs SET status = $2, error = $3, stage = NULL, finished_at = now() WHERE id = $1`, [id, error ? 'failed' : 'done', error]);
