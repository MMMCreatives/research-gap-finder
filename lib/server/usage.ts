/**
 * Usage metering: reserve before work, reconcile actual consumption after, release on failure or
 * cancellation. Modelled on counters:
 *
 *   users/{uid}/plan_usage/{uid}__{action}__{period}  { key, period, amount }  uses this month (reserved + committed)
 *   users/{uid}/plan_usage/{uid}__credits__{period}   { key, period, amount }  credits this month (reservations count at their reserved size)
 *   users/{uid}/plan_usage/{uid}__reservations        { runs: { [id]: Reservation } }  one entry per idempotency key
 *   anon_usage/{ipHash}                         { runs: { [id]: Reservation } }  visitors without an account (rolling 24 h)
 *   usage_keys/{id}                             { user_id | ip_hash, job_id }    which document holds a reservation
 *
 * Every change is one transaction over the counters and the reservation entry, so a retried request
 * never charges twice and concurrent requests cannot overspend. Settled entries are pruned after 60 days.
 */
import 'server-only';
import { ANON_LIMIT, CREDITS, planOf, type MeteredAction } from '@/lib/plans';
import { db, keyOf, now, type Tx } from './db';
import { HttpError } from './http';

export const period = (date = new Date()) => date.toISOString().slice(0, 7);
export const resetDate = (date = new Date()) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);

type Status = 'reserved' | 'committed' | 'released';
type Reservation = { action: string; period: string; reserved: number; credits: number; status: Status; job_id: string | null; idempotency_key: string; at: number };
type Runs = { runs?: Record<string, Reservation> };
type Pointer = { user_id: string | null; ip_hash: string | null; job_id: string | null };
type LedgerRow = { id: string; action: string; credits: number; reserved: number; status: Status; job_id: string | null; idempotency_key: string };

const PRUNE_MS = 60 * 86400_000;
const ledgerId = (idempotencyKey: string) => keyOf(idempotencyKey);
// Ids include the user so they stay unique across every user's plan_usage subcollection.
const counterId = (userId: string, key: string, p: string) => `${userId}__${key}__${p}`;
const toRow = (id: string, r: Reservation): LedgerRow => ({ id, action: r.action, credits: r.credits, reserved: r.reserved, status: r.status, job_id: r.job_id, idempotency_key: r.idempotency_key });

/** Where a scope's reservations live. */
const scopeDoc = (p: Pointer) =>
  p.user_id
    ? { collection: 'plan_usage', id: `${p.user_id}__reservations`, parent: { user_id: p.user_id, key: 'reservations' }, hint: { parent: p.user_id } }
    : { collection: 'anon_usage', id: keyOf(p.ip_hash), parent: { ip_hash: p.ip_hash }, hint: {} };

/** Adds `by` to a user's monthly counter inside a transaction (read first so the value is exact). */
async function bumpCounter(t: Tx, userId: string, key: string, p: string, by: number) {
  if (!by) return;
  const id = counterId(userId, key, p);
  const current = await t.get<{ amount: number }>('plan_usage', id, { parent: userId });
  t.set('plan_usage', id, { user_id: userId, key, period: p, amount: Math.max(0, (current?.amount ?? 0) + by), updated_at: now() });
}

const prune = (runs: Record<string, Reservation>) =>
  Object.fromEntries(Object.entries(runs).filter(([, r]) => r.status === 'reserved' || r.at > Date.now() - PRUNE_MS));

export async function usageSummary(userId: string) {
  const user = await db.get<{ plan: string }>('users', userId);
  const plan = planOf(user?.plan);
  const rows = await db.find<{ key: string; amount: number }>('plan_usage', { user_id: userId, period: period() });
  const used: Record<string, number> = {};
  let credits = 0;
  for (const row of rows) {
    if (row.key === 'credits') credits = row.amount ?? 0;
    else used[row.key] = row.amount ?? 0;
  }
  return { plan, period: period(), resetsOn: resetDate(), used, credits: { used: credits, limit: plan.credits } };
}

/**
 * Reserve `count` units of an action. Throws 402 with a recovery hint when the plan allowance or the
 * shared budget would be exceeded. Returns the existing reservation when the key was seen before.
 */
export async function reserve(input: { userId?: string | null; ipHash?: string | null; action: MeteredAction; idempotencyKey: string; jobId?: string; count?: number }): Promise<LedgerRow> {
  if (!input.userId && !input.ipHash) throw new HttpError(400, 'Usage needs a user or a network address.');
  const id = ledgerId(input.idempotencyKey);
  const reserved = CREDITS[input.action] * (input.count ?? 1);
  const p = period();
  const pointer: Pointer = { user_id: input.userId ?? null, ip_hash: input.userId ? null : input.ipHash ?? null, job_id: input.jobId ?? null };
  const scope = scopeDoc(pointer);
  const plan = input.userId ? planOf((await db.get<{ plan: string }>('users', input.userId))?.plan) : null;

  return db.transaction(async (t) => {
    const existingPointer = await t.get<Pointer>('usage_keys', id);
    const holder = await t.get<Runs>(scope.collection, scope.id, scope.hint);
    if (existingPointer) {
      const where = scopeDoc(existingPointer);
      const owner = where.collection === scope.collection && where.id === scope.id ? holder : await t.get<Runs>(where.collection, where.id, where.hint);
      const existing = owner?.runs?.[id];
      if (existing) return toRow(id, existing);
    }
    const runs = prune({ ...(holder?.runs ?? {}) });
    if (input.userId && plan) {
      const hint = { parent: input.userId };
      const uses = (await t.get<{ amount: number }>('plan_usage', counterId(input.userId, input.action, p), hint))?.amount ?? 0;
      const spent = (await t.get<{ amount: number }>('plan_usage', counterId(input.userId, 'credits', p), hint))?.amount ?? 0;
      const allowance = (plan.allowance as Record<string, number>)[input.action];
      if (allowance !== undefined && uses + 1 > allowance) {
        throw new HttpError(402, allowance === 0
          ? `${label(input.action)} is not included in the ${plan.name} plan.`
          : `You have used all ${allowance} ${label(input.action).toLowerCase()} in the ${plan.name} plan this month. It resets on ${resetDate()}.`, 'quota');
      }
      if (spent + reserved > plan.credits) {
        throw new HttpError(402, `This would exceed your monthly compute budget (${spent}/${plan.credits} credits used). It resets on ${resetDate()}. Try Quick depth, or fewer papers.`, 'quota');
      }
      t.set('plan_usage', counterId(input.userId, input.action, p), { user_id: input.userId, key: input.action, period: p, amount: uses + 1, updated_at: now() });
      t.set('plan_usage', counterId(input.userId, 'credits', p), { user_id: input.userId, key: 'credits', period: p, amount: spent + reserved, updated_at: now() });
    } else {
      const since = Date.now() - 24 * 3600_000;
      const recent = Object.values(runs).filter((r) => r.at > since && r.status !== 'released').length;
      if (recent >= ANON_LIMIT.perDay) throw new HttpError(429, `Free preliminary discovery is limited to ${ANON_LIMIT.perDay} runs a day without an account. Create a free account to continue.`, 'quota');
    }
    const entry: Reservation = { action: input.action, period: p, reserved, credits: 0, status: 'reserved', job_id: input.jobId ?? null, idempotency_key: input.idempotencyKey, at: Date.now() };
    runs[id] = entry;
    t.set(scope.collection, scope.id, { ...scope.parent, runs, updated_at: now() });
    t.set('usage_keys', id, { ...pointer, created_at: now() });
    return toRow(id, entry);
  });
}

/** Applies a settlement (commit or release) to the reservation behind `idempotencyKey`. Idempotent. */
async function settle(idempotencyKey: string, decide: (r: Reservation) => { status: Status; credits: number }) {
  const id = ledgerId(idempotencyKey);
  const pointer = await db.get<Pointer>('usage_keys', id);
  if (!pointer) return;
  const scope = scopeDoc(pointer);
  await db.transaction(async (t) => {
    const holder = await t.get<Runs>(scope.collection, scope.id, scope.hint);
    const entry = holder?.runs?.[id];
    if (!entry || entry.status !== 'reserved') return;
    const next = decide(entry);
    if (pointer.user_id) {
      // Committed: the month's credits move from the reserved size to the actual cost.
      // Released: the use and its reserved credits are returned.
      await bumpCounter(t, pointer.user_id, 'credits', entry.period, next.credits - entry.reserved);
      if (next.status === 'released') await bumpCounter(t, pointer.user_id, entry.action, entry.period, -1);
    }
    const runs = { ...holder!.runs, [id]: { ...entry, ...next, at: Date.now() } };
    t.set(scope.collection, scope.id, { ...scope.parent, runs: prune(runs), updated_at: now() });
  });
}

/** Commit actual consumption (never above the reservation). Idempotent. */
export async function commit(idempotencyKey: string, actualCredits?: number) {
  await settle(idempotencyKey, (r) => ({ status: 'committed', credits: Math.max(0, Math.min(r.reserved, Math.round(actualCredits ?? r.reserved))) }));
}

/** Release a reservation (failure, cancellation). Partial work can be committed instead. Idempotent. */
export async function release(idempotencyKey: string) {
  await settle(idempotencyKey, () => ({ status: 'released', credits: 0 }));
}

/** Open (still reserved) reservations made for a job, for settling when it ends. */
export async function jobReservations(jobId: string): Promise<LedgerRow[]> {
  const pointers = await db.find<Pointer & { id: string }>('usage_keys', { job_id: jobId });
  const out: LedgerRow[] = [];
  for (const pointer of pointers) {
    const scope = scopeDoc(pointer);
    const entry = (await db.get<Runs>(scope.collection, scope.id, scope.hint))?.runs?.[pointer.id];
    if (entry?.status === 'reserved') out.push(toRow(pointer.id, entry));
  }
  return out;
}

/** Move anonymous usage to the account that claimed its project. */
export async function claimUsage(jobIds: string[], userId: string) {
  for (const jobId of jobIds) {
    for (const pointer of await db.find<Pointer & { id: string }>('usage_keys', { job_id: jobId, user_id: null })) {
      if (!pointer.ip_hash) continue;
      const anon = scopeDoc(pointer);
      const mine = scopeDoc({ user_id: userId, ip_hash: null, job_id: jobId });
      await db.transaction(async (t) => {
        const from = await t.get<Runs>(anon.collection, anon.id, anon.hint);
        const to = await t.get<Runs>(mine.collection, mine.id, mine.hint);
        const entry = from?.runs?.[pointer.id];
        if (!entry) return;
        if (entry.status !== 'released') {
          await bumpCounter(t, userId, entry.action, entry.period, 1);
          await bumpCounter(t, userId, 'credits', entry.period, entry.status === 'reserved' ? entry.reserved : entry.credits);
        }
        const rest = { ...from!.runs };
        delete rest[pointer.id];
        t.set(anon.collection, anon.id, { ...anon.parent, runs: rest, updated_at: now() });
        t.set(mine.collection, mine.id, { ...mine.parent, runs: prune({ ...(to?.runs ?? {}), [pointer.id]: entry }), updated_at: now() });
        t.set('usage_keys', pointer.id, { user_id: userId, ip_hash: null, job_id: jobId, created_at: now() });
      });
    }
  }
}

function label(action: MeteredAction) {
  return ({ quick: 'Quick investigations', deep: 'Deep investigations', comprehensive: 'Comprehensive investigations', validation: 'Extra validations', novelty: 'Novelty checks', fulltext: 'Full-text extractions', assistant: 'Assistant messages', monitor_run: 'Monitoring runs', matrix_cell: 'Matrix cells' } as const)[action];
}
