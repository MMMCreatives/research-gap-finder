-- Research Gap Finder Open Source Edition (PostgreSQL 14+).
-- Application data is stored as documents (see lib/server/db.ts); uploaded files as bytes.

CREATE TABLE documents (
  collection text  NOT NULL,
  id         text  NOT NULL,
  data       jsonb NOT NULL,
  PRIMARY KEY (collection, id)
);
-- Equality filters use JSONB containment (data @> '{"project_id": "..."}').
CREATE INDEX documents_data_idx ON documents USING gin (data jsonb_path_ops);

CREATE TABLE objects (
  key          text PRIMARY KEY,
  content_type text NOT NULL,
  bytes        bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
