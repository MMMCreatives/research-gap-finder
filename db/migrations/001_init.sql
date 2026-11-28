-- Research Gap Finder Open Source Edition: initial schema (PostgreSQL 14+).

CREATE TABLE projects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL,
  topic       text NOT NULL,
  mode        text NOT NULL DEFAULT 'discover' CHECK (mode IN ('discover', 'validate')),
  statement   text,
  groups      text[] NOT NULL DEFAULT '{papers}',
  from_year   integer,
  to_year     integer,
  scope       jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  stage       text,
  ai          boolean NOT NULL DEFAULT false,
  log         jsonb NOT NULL DEFAULT '[]',
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX runs_project_idx ON runs (project_id, created_at DESC);

CREATE TABLE papers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  dedupe_key   text NOT NULL,
  -- Every identity key (doi:, pmid:, arxiv:, title:) so a record found again by another route merges.
  match_keys   text[] NOT NULL DEFAULT '{}',
  title        text NOT NULL,
  authors      jsonb NOT NULL DEFAULT '[]',
  year         integer,
  venue        text,
  doi          text,
  abstract     text,
  full_text    text,
  url          text,
  study_type   text,
  is_preprint  boolean NOT NULL DEFAULT false,
  is_retracted boolean NOT NULL DEFAULT false,
  fields       text[] NOT NULL DEFAULT '{}',
  cited_by     integer,
  providers    text[] NOT NULL DEFAULT '{}',
  source       text NOT NULL CHECK (source IN ('search', 'doi', 'bibtex', 'ris', 'pdf')),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'included', 'excluded')),
  screen_reason text,
  relevance    real,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, dedupe_key)
);
CREATE INDEX papers_project_idx ON papers (project_id, status);
CREATE INDEX papers_match_keys_idx ON papers USING gin (match_keys);

CREATE TABLE cells (
  paper_id    uuid NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  column_key  text NOT NULL,
  value       text,
  quote       text,
  status      text NOT NULL,
  origin      text NOT NULL,
  basis       text NOT NULL,
  edited      boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (paper_id, column_key)
);

CREATE TABLE gaps (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  basis_key    text NOT NULL,
  title        text NOT NULL,
  statement    text NOT NULL,
  origin       text NOT NULL,
  types        text[] NOT NULL DEFAULT '{}',
  conditions   text[] NOT NULL DEFAULT '{}',
  known        text,
  unresolved   text,
  why_matters  text,
  blocks       text,
  boundaries   text,
  basis        text,
  checks       text[] NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'candidate'
               CHECK (status IN ('candidate', 'provisional', 'supported', 'partially_addressed', 'addressed', 'rejected')),
  saved        boolean NOT NULL DEFAULT false,
  described_by text NOT NULL DEFAULT 'rules',
  check_result jsonb,
  checked_at   timestamptz,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, basis_key)
);
CREATE INDEX gaps_project_idx ON gaps (project_id, created_at DESC);

CREATE TABLE gap_evidence (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gap_id    uuid NOT NULL REFERENCES gaps(id) ON DELETE CASCADE,
  paper_id  uuid NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  quote     text,
  basis     text NOT NULL,
  note      text,
  UNIQUE (gap_id, paper_id)
);
