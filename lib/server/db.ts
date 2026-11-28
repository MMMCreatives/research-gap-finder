/**
 * Persistence: PostgreSQL, used as a document store (one JSONB table, `documents`; see
 * db/migrations). Tests use an in-memory backend with the same semantics (`resetDbForTests`).
 *
 * Callers use flat collection names (`projects`, `papers`, `gaps`, …). Documents are flat rows:
 * snake_case fields, JSON payloads kept as strings in `*_json` fields, flags stored as 0/1 numbers.
 * Every document also stores its own `id`; project data carries `project_id`.
 *
 * Querying: equality filters run in SQL (JSONB containment, GIN-indexed). Everything is re-checked
 * in memory with SQL semantics (`null` and a missing field are the same thing), and ordering and
 * paging are applied in memory, so every backend returns the same answer.
 *
 * Uniqueness: enforced with deterministic document ids (`keyOf(...)`) and `create()` (insert-if-absent).
 * Cascades: every project-scoped document carries `project_id`; `deleteProjectData` / `deleteUserData`
 * remove dependants explicitly. Defaults from the old schema are applied by `create`/`set`.
 */
import 'server-only';
import { Pool } from 'pg';
import { deletePrefix } from './storage';

export type Row = Record<string, unknown>;
export type Op = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'not-in';
/** Object form: `{field: value}` is equality, an array value is `in`, `undefined` is ignored. */
export type Where = Row | [string, Op, unknown][];
export type Order = string | [string, 'asc' | 'desc'];
export type FindOptions = { orderBy?: Order[]; limit?: number; offset?: number; select?: string[] };

/** Atomic numeric increment for `update` / `set({merge})`. */
export class Increment {
  constructor(readonly by: number) {}
}
export const increment = (by = 1) => new Increment(by);

// ------------------------------------------------------------------ helpers

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();
let seqCounter = 0;
/** Monotonic numeric id (replaces INTEGER AUTOINCREMENT): milliseconds × 1000 + counter. */
export const seq = () => Date.now() * 1000 + (seqCounter = (seqCounter + 1) % 1000);

/** Deterministic document id from parts (replaces composite primary keys / UNIQUE). */
export function keyOf(...parts: unknown[]): string {
  const escape = (p: unknown) => String(p ?? '').replace(/[/%~]/g, (c) => ({ '/': '%2F', '%': '%25', '~': '%7E' })[c]!);
  const raw = parts.map(escape).join('~');
  const safe = raw.replace(/^\.\.?$/, '_$&');
  if (safe.length <= 700 && !/^__.*__$/.test(safe)) return safe;
  // Long keys: readable prefix + FNV-1a 64-bit hash.
  let h1 = 0x811c9dc5,
    h2 = 0x01000193;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return `${safe.slice(0, 200)}-${h1.toString(16)}${h2.toString(16)}`;
}

export const json = <T>(value: unknown, fallback: T): T => {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

// ------------------------------------------------------------------ schema defaults & cascades

/** Column defaults carried over from the SQL schema; applied when a document is created. */
const DEFAULTS: Record<string, Row> = {
  users: { plan: 'free', level: null, discipline: null, email_verified: 0, billing_customer: null, billing_subscription: null, billing_subscription_at: null },
  projects: { scope_json: '{}', status: 'draft', archived: 0, owner_id: null, anon_token_hash: null, ip_hash: null, objective: null, statement: null, discipline: null, level: null },
  jobs: { stage: null, stages_json: '{}', progress: 0, message: null, budget_json: '{}', usage_json: '{}', params_json: '{}', error: null, cancel_requested: 0, attempts: 0, heartbeat_at: null, started_at: null, finished_at: null },
  searches: { filters_json: '{}', found: 0, new_papers: 0, error: null, job_id: null, gap_id: null },
  papers: { openalex_id: null, keywords_json: '[]', fields_json: '[]', references_json: null, authors_json: '[]', is_preprint: 0, is_retracted: 0, providers_json: '[]', keys_json: '[]', found_by_json: '[]', origin: 'discovery', relevance: null, screening: 'pending', screen_reason: null, screen_actor: null, fulltext_status: 'none', fulltext_json: null, fulltext_key: null, fulltext_chars: 0, fulltext_sections: 0, notes: null, tags_json: '[]', notices_json: '[]' },
  screening_log: { phase: 'abstract' },
  matrix_columns: { builtin: 0 },
  cells: { schema_version: 1, edited: 0, history_json: '[]' },
  gaps: { types_json: '[]', conditions_json: '[]', checks_json: '[]', decided_by: 'engine', ongoing: 0, emerging: 0, saved: 0, monitored: 0, version: 1, parent_id: null, merged_into: null, grade: null },
  gap_validations: { queries_json: '[]', results: 0, failed: 0, fulltext_read: 0 },
  monitors: { active: 1, cadence_days: 7, last_run_at: null, next_run_at: null },
  monitor_events: { payload_json: '{}', review: 'new' },
  claims: { review: 'candidate' },
  claim_relations: { reviewed: 0 },
  assistant_messages: { context_json: '{}' },
  public_gaps: { status: 'candidate' },
  recovery_tokens: { used: 0 },
};

/** Collections whose documents carry `project_id` and are deleted with their project. */
export const PROJECT_COLLECTIONS = [
  'jobs', 'job_events', 'job_keys', 'job_stages', 'searches', 'papers', 'paper_keys', 'screening_log', 'matrix_columns', 'cells',
  'gaps', 'gap_evidence', 'gap_validations', 'gap_versions', 'reports', 'monitors', 'monitor_events', 'uploads',
  'project_preferences', 'claims', 'claim_relations', 'citation_edges', 'topics', 'registry_records', 'assistant_messages',
  'request_keys',
] as const;

/** Collections whose documents carry `user_id` or `owner_id` and are deleted with their user. */
const USER_COLLECTIONS: [string, string][] = [
  ['sessions', 'user_id'], ['recovery_tokens', 'user_id'], ['plan_usage', 'user_id'], ['usage_keys', 'user_id'], ['request_keys', 'user_id'],
  ['schema_templates', 'owner_id'], ['connections', 'owner_id'], ['monitors', 'owner_id'],
];

/**
 * Where documents live. A collection listed here is a subcollection of `{parent}/{doc[field]}`;
 * every other collection is top-level. Documents in a subcollection must carry the parent field.
 */
export const LAYOUT: Record<string, { parent: string; field: string }> = {
  ...Object.fromEntries(
    PROJECT_COLLECTIONS.filter((c) => c !== 'request_keys').map((c) => [c, { parent: 'projects', field: 'project_id' }]),
  ),
  connections: { parent: 'users', field: 'owner_id' },
  schema_templates: { parent: 'users', field: 'owner_id' },
  plan_usage: { parent: 'users', field: 'user_id' },
};

/** Removes every document belonging to a project (subcollections and Storage files), then the project. */
export async function deleteProjectData(id: string) {
  for (const collection of PROJECT_COLLECTIONS) await db.removeWhere(collection, { project_id: id });
  await deletePrefix(`projects/${id}/`);
  await db.remove('projects', id);
}

/** Removes a user's projects (with their data), owned documents and the user document. */
export async function deleteUserData(userId: string) {
  for (const project of await db.find<{ id: string }>('projects', { owner_id: userId }, { select: ['id'] }))
    await deleteProjectData(project.id);
  for (const [collection, field] of USER_COLLECTIONS) await db.removeWhere(collection, { [field]: userId });
  await db.remove('users', userId);
}

// ------------------------------------------------------------------ in-memory filtering

type Filter = [string, Op, unknown];
const toFilters = (where?: Where): Filter[] =>
  !where
    ? []
    : Array.isArray(where)
      ? where
      : Object.entries(where)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => [k, Array.isArray(v) ? 'in' : '==', v] as Filter);

const norm = (v: unknown) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v);
function compare(a: unknown, b: unknown): number {
  a = norm(a);
  b = norm(b);
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : 1;
}
const equal = (a: unknown, b: unknown) => compare(a, b) === 0;

function matches(row: Row, filters: Filter[]) {
  return filters.every(([field, op, value]) => {
    const v = row[field];
    switch (op) {
      case '==': return equal(v, value);
      case '!=': return !equal(v, value);
      case 'in': return (value as unknown[]).some((x) => equal(v, x));
      case 'not-in': return !(value as unknown[]).some((x) => equal(v, x));
      // Like SQL, comparisons with NULL are false.
      case '<': return norm(v) !== null && compare(v, value) < 0;
      case '<=': return norm(v) !== null && compare(v, value) <= 0;
      case '>': return norm(v) !== null && compare(v, value) > 0;
      case '>=': return norm(v) !== null && compare(v, value) >= 0;
    }
  });
}

/** SQL-like ordering: NULLs sort first ascending, last descending. */
function shape<T>(rows: Row[], options: FindOptions = {}): T[] {
  let out = rows;
  if (options.orderBy?.length) {
    const orders = options.orderBy.map((o) => (typeof o === 'string' ? ([o, 'asc'] as const) : o));
    out = [...out].sort((a, b) => {
      for (const [field, dir] of orders) {
        const c = compare(a[field], b[field]);
        if (c) return dir === 'desc' ? -c : c;
      }
      return 0;
    });
  }
  if (options.offset) out = out.slice(options.offset);
  if (options.limit !== undefined) out = out.slice(0, options.limit);
  return out as T[];
}

function applyPatch(target: Row, patch: Row) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    target[k] = v instanceof Increment ? Number(target[k] ?? 0) + v.by : v;
  }
  return target;
}
const withDefaults = (collection: string, id: string, data: Row): Row => {
  const row: Row = { ...(DEFAULTS[collection] ?? {}), id };
  return applyPatch(row, data);
};

// ------------------------------------------------------------------ backend interface

export type Write =
  | { op: 'set'; collection: string; id: string; data: Row; merge?: boolean }
  | { op: 'create'; collection: string; id: string; data: Row }
  | { op: 'update'; collection: string; id: string; data: Row }
  | { op: 'delete'; collection: string; id: string };

/** `parent`: the parent document id of a subcollection document, when known (saves a lookup). */
export type GetOptions = { parent?: string };

export interface Tx {
  get<T = Row>(collection: string, id: string, options?: GetOptions): Promise<T | undefined>;
  find<T = Row>(collection: string, where?: Where, options?: FindOptions): Promise<T[]>;
  set(collection: string, id: string, data: Row, options?: { merge?: boolean }): void;
  create(collection: string, id: string, data: Row): void;
  update(collection: string, id: string, data: Row): void;
  remove(collection: string, id: string): void;
}

/** What runFind asks a backend for. With `paged`, ordering/offset/limit must be applied exactly. */
type Query = { filters: Filter[]; orderBy?: [string, 'asc' | 'desc'][]; limit?: number; offset?: number; select?: string[] };

interface Backend {
  get(collection: string, id: string, tx?: string, parent?: string): Promise<Row | undefined>;
  getMany(collection: string, ids: string[]): Promise<Row[]>;
  /** `paged` is true when the backend applied orderBy/offset/limit itself. */
  query(collection: string, query: Query, tx?: string): Promise<{ rows: Row[]; paged: boolean }>;
  count(collection: string, filters: Filter[]): Promise<number>;
  /** Returns false when a precondition (create on existing / update on missing) fails. */
  commit(writes: Write[], tx?: string): Promise<boolean>;
  transaction<T>(fn: (txId: string | undefined) => Promise<{ result: T; writes: Write[] }>): Promise<T>;
}

// ------------------------------------------------------------------ memory backend (tests)

class MemoryBackend implements Backend {
  data = new Map<string, Map<string, Row>>();
  private lock: Promise<unknown> = Promise.resolve();
  private table(name: string) {
    let t = this.data.get(name);
    if (!t) this.data.set(name, (t = new Map()));
    return t;
  }
  async get(collection: string, id: string) {
    const row = this.table(collection).get(id);
    return row ? structuredClone(row) : undefined;
  }
  async getMany(collection: string, ids: string[]) {
    return ids.map((id) => this.table(collection).get(id)).filter(Boolean).map((r) => structuredClone(r!));
  }
  async query(collection: string, query: Query) {
    const rows = [...this.table(collection).values()].filter((r) => matches(r, query.filters)).map((r) => structuredClone(r));
    return { rows, paged: false };
  }
  async count(collection: string, filters: Filter[]) {
    return [...this.table(collection).values()].filter((r) => matches(r, filters)).length;
  }
  async commit(writes: Write[]) {
    for (const w of writes) {
      const t = this.table(w.collection);
      if (w.op === 'create' && t.has(w.id)) return false;
      if (w.op === 'update' && !t.has(w.id)) return false;
    }
    for (const w of writes) {
      const t = this.table(w.collection);
      if (w.op === 'delete') t.delete(w.id);
      else if (w.op === 'update' || (w.op === 'set' && w.merge && t.has(w.id))) applyPatch(t.get(w.id)!, cloneData(w.data));
      else t.set(w.id, applyPatch({ id: w.id }, cloneData(w.data)));
    }
    return true;
  }
  async transaction<T>(fn: (tx: undefined) => Promise<{ result: T; writes: Write[] }>) {
    const run = this.lock.then(async () => {
      const { result, writes } = await fn(undefined);
      if (!(await this.commit(writes))) throw new PreconditionError();
      return result;
    });
    this.lock = run.catch(() => undefined);
    return run;
  }
}
const cloneData = (data: Row): Row =>
  Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v instanceof Increment ? v : structuredClone(v)]));

export class PreconditionError extends Error {
  constructor() {
    super('Document precondition failed.');
    this.name = 'PreconditionError';
  }
}

// ------------------------------------------------------------------ PostgreSQL backend

/** What the backend needs from a connection pool: `pg.Pool`, or a PGlite adapter in tests. */
export type PgClient = { query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>; release(): void };
export type PgPool = { query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>; connect(): Promise<PgClient> };

/** Advisory lock key that serializes optimistic transactions (claims, counters, quotas). */
const TX_LOCK = 724_311;

/**
 * Documents in one JSONB table (`documents`, see db/migrations). Equality filters on scalar values
 * run in SQL with JSONB containment (GIN-indexed); every other filter, ordering and paging is
 * applied by `runFind` in memory, exactly as for the other backends. Writes run in a SQL transaction
 * with row locks, so preconditions and increments are atomic.
 */
class PostgresBackend implements Backend {
  private clients = new Map<string, PgClient>();
  constructor(private pool: PgPool) {}

  private runner(tx?: string) {
    return (tx && this.clients.get(tx)) || this.pool;
  }

  async get(collection: string, id: string, tx?: string) {
    const { rows } = await this.runner(tx).query('SELECT data FROM documents WHERE collection = $1 AND id = $2', [collection, id]);
    return rows[0]?.data as Row | undefined;
  }

  async getMany(collection: string, ids: string[]) {
    const { rows } = await this.pool.query('SELECT data FROM documents WHERE collection = $1 AND id = ANY($2::text[])', [collection, ids]);
    return rows.map((r) => r.data as Row);
  }

  private where(collection: string, filters: Filter[]) {
    const params: unknown[] = [collection];
    const clauses = ['collection = $1'];
    for (const [field, op, value] of filters) {
      if (op !== '==' || !scalar(value)) continue;
      params.push(JSON.stringify({ [field]: typeof value === 'boolean' ? Number(value) : value }));
      clauses.push(`data @> $${params.length}::jsonb`);
    }
    return { sql: clauses.join(' AND '), params };
  }

  async query(collection: string, query: Query, tx?: string) {
    const { sql, params } = this.where(collection, query.filters);
    const { rows } = await this.runner(tx).query(`SELECT data FROM documents WHERE ${sql}`, params);
    return { rows: rows.map((r) => r.data as Row), paged: false };
  }

  async count(collection: string, filters: Filter[]) {
    if (filters.every(([, op, v]) => op === '==' && scalar(v))) {
      const { sql, params } = this.where(collection, filters);
      const { rows } = await this.pool.query(`SELECT count(*)::int AS n FROM documents WHERE ${sql}`, params);
      return Number(rows[0]?.n ?? 0);
    }
    return (await this.query(collection, { filters })).rows.filter((r) => matches(r, filters)).length;
  }

  /** Applies writes on `client` inside its open transaction; false when a precondition fails. */
  private async apply(client: PgClient, writes: Write[]) {
    for (const w of writes) {
      const { rows } = await client.query('SELECT data FROM documents WHERE collection = $1 AND id = $2 FOR UPDATE', [w.collection, w.id]);
      const current = rows[0]?.data as Row | undefined;
      if (w.op === 'create' && current) return false;
      if (w.op === 'update' && !current) return false;
      if (w.op === 'delete') {
        await client.query('DELETE FROM documents WHERE collection = $1 AND id = $2', [w.collection, w.id]);
        continue;
      }
      const next =
        w.op === 'update' || (w.op === 'set' && w.merge && current)
          ? applyPatch(current!, w.data)
          : applyPatch({ id: w.id }, w.data);
      await client.query(
        `INSERT INTO documents (collection, id, data) VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data`,
        [w.collection, w.id, JSON.stringify(next)],
      );
    }
    return true;
  }

  async commit(writes: Write[], tx?: string) {
    if (!writes.length) return true;
    const open = tx && this.clients.get(tx);
    if (open) return this.apply(open, writes);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const applied = await this.apply(client, writes);
      await client.query(applied ? 'COMMIT' : 'ROLLBACK');
      return applied;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async transaction<T>(fn: (txId: string | undefined) => Promise<{ result: T; writes: Write[] }>) {
    const client = await this.pool.connect();
    const txId = newId();
    this.clients.set(txId, client);
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [TX_LOCK]);
      const { result, writes } = await fn(txId);
      if (!(await this.apply(client, writes))) {
        await client.query('ROLLBACK');
        throw new PreconditionError();
      }
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      this.clients.delete(txId);
      client.release();
    }
  }
}

/** The process-wide pool from DATABASE_URL (kept across dev-server reloads). */
function postgresPool(): PgPool {
  const holder = globalThis as unknown as { __rgfPool?: PgPool };
  if (!holder.__rgfPool) {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env and point it at PostgreSQL.');
    holder.__rgfPool = new Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL_MAX ?? 10) }) as unknown as PgPool;
  }
  return holder.__rgfPool;
}

// ------------------------------------------------------------------ public API

const globalForDb = globalThis as unknown as { __researchStore?: Backend };
const backend = (): Backend =>
  (globalForDb.__researchStore ??= process.env.DB_BACKEND === 'memory' ? new MemoryBackend() : new PostgresBackend(postgresPool()));

/** Tests: a fresh, empty in-memory store. */
export function resetDbForTests() {
  globalForDb.__researchStore = new MemoryBackend();
}

/** Tests: route the store to a PostgreSQL-compatible pool (PGlite). */
export function usePostgresForTests(pool: PgPool) {
  globalForDb.__researchStore = new PostgresBackend(pool);
}

const scalar = (v: unknown) => v !== null && v !== undefined && typeof v !== 'object';
/**
 * Filters a backend evaluates like SQL: equality/IN on non-null values, and range comparisons
 * (which, like SQL, never match NULL or a missing field). `!=`/NOT IN are sent too — a backend
 * returns a superset (rows with a null value) that the in-memory check removes.
 */
const pushable = (filters: Filter[]) =>
  filters.filter(([, op, v]) =>
    op === 'in' || op === 'not-in'
      ? Array.isArray(v) && v.length > 0 && v.length <= (op === 'in' ? 30 : 10) && v.every(scalar)
      : scalar(v),
  );
/** Filters whose server result is exact, so a server-side LIMIT cannot drop matching rows. */
const exact = ([, op]: Filter) => op !== '!=' && op !== 'not-in';
/** Fields every document has, so server-side ordering by them never drops documents. */
const ALWAYS_PRESENT = new Set(['id', 'created_at', 'updated_at', 'retrieved_at', 'checked_at', 'position', 'code', 'version', 'round', 'period']);

const orders = (options?: FindOptions) =>
  (options?.orderBy ?? []).map((o) => (typeof o === 'string' ? ([o, 'asc'] as [string, 'asc']) : o));

/** Query shapes, recorded when RECORD_QUERY_SHAPES is set (scripts/firestore-indexes.ts builds indexes from them). */
export type QueryShape = { collection: string; group: boolean; filters: [string, Op][]; orderBy: [string, 'asc' | 'desc'][] };
function recordShape(collection: string, filters: Filter[], orderBy: [string, 'asc' | 'desc'][]) {
  if (!process.env.RECORD_QUERY_SHAPES) return;
  const layout = LAYOUT[collection];
  const routed = Boolean(layout && filters.some(([f, op, v]) => f === layout.field && op === '==' && typeof v === 'string'));
  const shapes = ((globalThis as unknown as { __queryShapes?: QueryShape[] }).__queryShapes ??= []);
  shapes.push({
    collection,
    group: Boolean(layout && !routed),
    filters: filters.filter(([f]) => !(routed && f === layout!.field)).map(([f, op]) => [f, op] as [string, Op]),
    orderBy,
  });
}

async function runFind<T>(where: Where | undefined, options: FindOptions | undefined, collection: string, tx?: string) {
  const filters = toFilters(where);
  // Empty IN list matches nothing (SQL `IN ()` is never true).
  if (filters.some(([, op, v]) => op === 'in' && Array.isArray(v) && v.length === 0)) return [] as T[];
  const orderBy = orders(options);
  const select = options?.select
    ? [...new Set([...options.select, ...filters.map(([f]) => f), ...orderBy.map(([f]) => f)])]
    : undefined;
  const pushed = pushable(filters);
  const ranges = filters.filter(([, op]) => op !== '==' && op !== 'in').map(([f]) => f);
  // Ordering/limits go to the backend only when its answer is provably the SQL answer: every filter
  // pushed and exact, every ordered field present on all documents, and range fields ordered first.
  const serverPaged =
    (options?.limit !== undefined || Boolean(options?.offset)) &&
    pushed.length === filters.length &&
    filters.every(exact) &&
    orderBy.every(([f]) => ALWAYS_PRESENT.has(f)) &&
    ranges.every((f, i) => orderBy[i]?.[0] === f);
  recordShape(collection, pushed, serverPaged ? orderBy : []);
  const { rows, paged } = await backend().query(
    collection,
    { filters: pushed, select, ...(serverPaged ? { orderBy, limit: options?.limit, offset: options?.offset } : {}) },
    tx,
  );
  const matched = rows.filter((r) => matches(r, filters));
  return paged ? shape<T>(matched, { orderBy: options?.orderBy }) : shape<T>(matched, options);
}

/** A document in a subcollection must name its parent; checking here keeps both backends alike. */
function checkParent(collection: string, id: string, data: Row) {
  const layout = LAYOUT[collection];
  if (layout && (typeof data[layout.field] !== 'string' || !data[layout.field]))
    throw new Error(`${collection}/${id}: the parent field ${layout.field} is required.`);
}
const prepare = (w: Write): Write => {
  if (w.op === 'create' || (w.op === 'set' && !w.merge)) {
    const data = withDefaults(w.collection, w.id, w.data);
    checkParent(w.collection, w.id, data);
    return { ...w, data };
  }
  return w;
};

export const db = {
  get: async <T = Row>(collection: string, id: string, options?: GetOptions) =>
    (await backend().get(collection, id, undefined, options?.parent)) as T | undefined,
  /** Fetches many documents by id (missing ids are skipped; order not guaranteed). */
  getMany: async <T = Row>(collection: string, ids: string[]) =>
    ids.length ? ((await backend().getMany(collection, [...new Set(ids)])) as T[]) : [],
  find: <T = Row>(collection: string, where?: Where, options?: FindOptions) => runFind<T>(where, options, collection),
  first: async <T = Row>(collection: string, where?: Where, options?: FindOptions) =>
    (await runFind<T>(where, { ...options, limit: 1 }, collection))[0],
  count: async (collection: string, where?: Where) => {
    const filters = toFilters(where);
    const pushed = pushable(filters);
    if (filters.some(([, op, v]) => op === 'in' && Array.isArray(v) && v.length === 0)) return 0;
    if (pushed.length === filters.length && filters.every(exact)) {
      recordShape(collection, pushed, []);
      return backend().count(collection, pushed);
    }
    return (await runFind(where, { select: ['id'] }, collection)).length;
  },
  /** Insert-if-absent. Returns false when the document already exists (INSERT OR IGNORE). */
  create: (collection: string, id: string, data: Row) => backend().commit([prepare({ op: 'create', collection, id, data })]),
  /** Full write (or merge with `{merge: true}`); defaults are applied to full writes. */
  set: async (collection: string, id: string, data: Row, options?: { merge?: boolean }) => {
    await backend().commit([prepare({ op: 'set', collection, id, data, merge: options?.merge })]);
  },
  /** Patches an existing document. Returns false when it does not exist. */
  update: (collection: string, id: string, patch: Row) => backend().commit([{ op: 'update', collection, id, data: patch }]),
  remove: async (collection: string, id: string) => {
    await backend().commit([{ op: 'delete', collection, id }]);
  },
  /** Patches every matching document; returns how many were changed. */
  updateWhere: async (collection: string, where: Where, patch: Row) => {
    const rows = await runFind<{ id: string }>(where, { select: ['id'] }, collection);
    for (let i = 0; i < rows.length; i += 400)
      await backend().commit(rows.slice(i, i + 400).map((r) => ({ op: 'update' as const, collection, id: r.id, data: patch })));
    return rows.length;
  },
  removeWhere: async (collection: string, where: Where) => {
    const rows = await runFind<{ id: string }>(where, { select: ['id'] }, collection);
    for (let i = 0; i < rows.length; i += 400)
      await backend().commit(rows.slice(i, i + 400).map((r) => ({ op: 'delete' as const, collection, id: r.id })));
    return rows.length;
  },
  /** Several writes applied atomically (max 500). Full `set`/`create` writes get defaults. */
  batch: async (writes: Write[]) => {
    const prepared = writes.map(prepare);
    for (let i = 0; i < prepared.length; i += 450)
      if (!(await backend().commit(prepared.slice(i, i + 450)))) throw new PreconditionError();
  },
  /**
   * Optimistic transaction: reads see a consistent snapshot, writes commit atomically, and the function
   * is retried on contention. Use for read-check-write sequences (claims, counters, quotas).
   */
  transaction: <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
    backend().transaction(async (txId) => {
      const writes: Write[] = [];
      const tx: Tx = {
        get: async <R = Row>(collection: string, id: string, options?: GetOptions) =>
          (await backend().get(collection, id, txId, options?.parent)) as R | undefined,
        find: <R = Row>(collection: string, where?: Where, options?: FindOptions) => runFind<R>(where, options, collection, txId),
        set: (collection, id, data, options) => void writes.push(prepare({ op: 'set', collection, id, data, merge: options?.merge })),
        create: (collection, id, data) => void writes.push(prepare({ op: 'create', collection, id, data })),
        update: (collection, id, data) => void writes.push({ op: 'update', collection, id, data }),
        remove: (collection, id) => void writes.push({ op: 'delete', collection, id }),
      };
      const result = await fn(tx);
      return { result, writes };
    }),
};
