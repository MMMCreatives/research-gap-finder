import 'server-only';
import { createHash } from 'node:crypto';
import { db, keyOf, now } from './db';
import { HttpError } from './http';

/**
 * The actor, payload and response belong to one creation request: a repeated key with the same
 * payload returns the stored result. `owner` links the record to its user/project so deletions can
 * remove it (`project` reads the project id from the result).
 */
export async function once<T>(
  key: string,
  payload: unknown,
  create: () => T | Promise<T>,
  owner: { userId?: string | null; project?: (result: T) => string | null | undefined } = {},
): Promise<T> {
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');
  const id = keyOf(key);
  const existing = await db.get<{ fingerprint: string; result_json: string }>('request_keys', id);
  if (existing) {
    if (existing.fingerprint !== fingerprint)
      throw new HttpError(
        409,
        'This request key was already used with different inputs.',
      );
    return JSON.parse(existing.result_json) as T;
  }
  const result = await create();
  const stored = await db.create('request_keys', id, {
    key,
    fingerprint,
    result_json: JSON.stringify(result),
    user_id: owner.userId ?? null,
    project_id: owner.project?.(result) ?? null,
    created_at: now(),
  });
  // A concurrent duplicate won the race: return its result (its work is the one recorded).
  if (!stored) {
    const winner = await db.get<{ fingerprint: string; result_json: string }>('request_keys', id);
    if (winner && winner.fingerprint === fingerprint) return JSON.parse(winner.result_json) as T;
  }
  return result;
}
