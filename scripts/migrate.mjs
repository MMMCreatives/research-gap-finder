// Applies every db/migrations/*.sql file not yet recorded in schema_migrations, in name order.
// Usage: pnpm db:migrate   (reads DATABASE_URL from the environment or .env)
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

try {
  process.loadEnvFile?.('.env');
} catch {
  // No .env file: rely on the environment.
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const dir = path.join(import.meta.dirname, '..', 'db', 'migrations');
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  // Paper titles and abstracts come in every script; a WIN1252 or LATIN1 database cannot store them.
  const { rows: [enc] } = await client.query('SHOW server_encoding');
  if (enc.server_encoding !== 'UTF8') {
    console.error(`The database uses ${enc.server_encoding} encoding. Create it with UTF8, e.g. CREATE DATABASE rgf ENCODING 'UTF8' TEMPLATE template0;`);
    process.exitCode = 1;
    throw new Error('Database encoding must be UTF8.');
  }
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  console.log('database is up to date');
} finally {
  await client.end();
}
