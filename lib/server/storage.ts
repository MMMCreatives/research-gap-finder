/**
 * Private file storage (uploaded PDFs) in PostgreSQL (`objects` table). Keys are paths such as
 * `private/{user}/{project}/{id}.pdf`; `deletePrefix` removes everything under a project.
 */
import 'server-only';
import { Pool } from 'pg';

type Runner = { query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }> };
let override: Runner | null = null;

/** Tests: store objects through another pool (PGlite). */
export function useStorageForTests(runner: Runner | null) {
  override = runner;
}

function runner(): Runner {
  if (override) return override;
  const holder = globalThis as unknown as { __rgfPool?: Runner };
  if (!holder.__rgfPool) {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error('DATABASE_URL is not set.');
    holder.__rgfPool = new Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL_MAX ?? 10) });
  }
  return holder.__rgfPool;
}

/** In-memory objects when the database itself is in memory (tests read this map). */
const memory = ((globalThis as unknown as { __researchObjects?: Map<string, Uint8Array> }).__researchObjects ??= new Map());
const inMemory = () => process.env.DB_BACKEND === 'memory' && !override;

export async function putObject(key: string, bytes: Uint8Array, contentType: string) {
  if (inMemory()) return void memory.set(key, bytes);
  await runner().query(
    `INSERT INTO objects (key, content_type, bytes) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET content_type = EXCLUDED.content_type, bytes = EXCLUDED.bytes`,
    [key, contentType, Buffer.from(bytes)],
  );
}

export async function getObject(key: string): Promise<Uint8Array | null> {
  if (inMemory()) return memory.get(key) ?? null;
  const { rows } = await runner().query('SELECT bytes FROM objects WHERE key = $1', [key]);
  return rows[0] ? new Uint8Array(rows[0].bytes) : null;
}

export async function deleteObject(key: string) {
  if (inMemory()) return void memory.delete(key);
  await runner().query('DELETE FROM objects WHERE key = $1', [key]);
}

export async function deletePrefix(prefix: string): Promise<number> {
  if (inMemory()) {
    const keys = [...memory.keys()].filter((k) => k.startsWith(prefix));
    keys.forEach((k) => memory.delete(k));
    return keys.length;
  }
  const { rowCount } = await runner().query("DELETE FROM objects WHERE starts_with(key, $1)", [prefix]);
  return rowCount ?? 0;
}
