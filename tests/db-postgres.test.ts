/** The same data-layer semantics on the PostgreSQL backend (PGlite: real Postgres in WASM). */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll } from 'vitest';
import { resetDbForTests, usePostgresForTests, type PgPool } from '@/lib/server/db';
import { dbSuite } from './fixtures/db-suite';

let pg: PGlite;

/**
 * PGlite is a single connection, so the adapter hands it out one holder at a time; a transaction
 * keeps it until release(). Plain queries wait their turn, as they would for a free pool client.
 */
function pglitePool(db: PGlite): PgPool {
  let queue: Promise<void> = Promise.resolve();
  const acquire = () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const ready = queue;
    queue = queue.then(() => held);
    return ready.then(() => release);
  };
  const run = (text: string, params?: unknown[]) => db.query(text, params as never[]).then((r) => ({ rows: r.rows as any[], rowCount: r.affectedRows ?? null }));
  return {
    async query(text, params) {
      const release = await acquire();
      try {
        return await run(text, params);
      } finally {
        release();
      }
    },
    async connect() {
      const release = await acquire();
      return { query: run, release };
    },
  };
}

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(await readFile(path.join(import.meta.dirname, '..', 'db', 'migrations', '001_init.sql'), 'utf8'));
});

afterAll(async () => {
  resetDbForTests();
  await pg.close();
});

dbSuite(async () => {
  await pg.exec('TRUNCATE documents, objects');
  usePostgresForTests(pglitePool(pg));
});
