import 'server-only';
import { Pool } from 'pg';

/**
 * One small query interface over Postgres. Production uses a `pg` pool from `DATABASE_URL`; tests
 * swap in PGlite (real Postgres in WASM) through `setDatabase`, so every query runs the same SQL.
 */
export type Queryable = {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
};

let override: Queryable | null = null;

function pool(): Queryable {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env and point it at Postgres.');
  // One pool per process, kept across dev-server hot reloads.
  const holder = globalThis as unknown as { __rgfPool?: Pool };
  holder.__rgfPool ??= new Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL_MAX ?? 10) });
  return holder.__rgfPool as unknown as Queryable;
}

/** Tests only: route every query to another database (PGlite). */
export function setDatabase(db: Queryable | null) {
  override = db;
}

export async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const result = await (override ?? pool()).query<T>(text, params);
  return result.rows;
}

export async function one<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T | null> {
  return (await query<T>(text, params))[0] ?? null;
}

/** JSON values are always sent as text and cast with `::jsonb`, so arrays never become Postgres arrays. */
export const json = (value: unknown) => JSON.stringify(value ?? null);
