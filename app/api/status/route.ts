import { connection } from 'next/server';
import { authEnabled } from '@/lib/auth';
import { query } from '@/lib/db';
import { route } from '@/lib/http';
import { llmAvailable } from '@/lib/llm';

/** Health check for Docker and the UI: database reachable, AI configured, password gate on. */
export const GET = route(async () => {
  await connection();
  let database = true;
  try {
    await query('SELECT 1 FROM projects LIMIT 1');
  } catch {
    database = false;
  }
  return Response.json({ database, ai: llmAvailable(), auth: authEnabled() }, { status: database ? 200 : 503 });
});
