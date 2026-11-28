/**
 * Durable jobs, advanced by requests and a server timer — no queue service.
 *
 * State lives in the database: `jobs` (status, stage statuses, progress, usage, lease heartbeat),
 * `job_events` (log) and `job_stages` (each completed stage's result, so a resumed run skips it).
 *
 * How work runs: `advanceJob(id)` takes a lease (heartbeat), runs the handler and lets it start new
 * stages until its time slice is used up, then yields — the job stays `running` with the lease
 * released, and the next call picks up after the last completed stage. Calls come from:
 *   - the browser: `JobProgress` keeps one `POST /api/jobs/:id {action:'advance'}` in flight while a job is active;
 *   - `kick()` right after enqueue/retry (background, via the Workers `waitUntil` when available);
 *   - `pumpJobs()`, which any API request may trigger to keep unattended jobs (monitors) moving.
 * A lease whose heartbeat stops (crash, timeout) is taken over after LEASE_MS. Cancellation is cooperative.
 */
import "server-only";
import { planOf, type Depth } from "@/lib/plans";
import { db, json, keyOf, newId, now, seq } from "./db";
import { HttpError } from "./http";
import { commit, jobReservations, release, reserve } from "./usage";
import { reportError } from "@/lib/errorReporter";

export type JobKind =
  "discovery" | "challenge" | "extract" | "opportunity" | "monitor";
export type JobStatus =
  "queued" | "running" | "succeeded" | "partial" | "failed" | "cancelled";
export type StageState = {
  status: "pending" | "running" | "done" | "failed" | "skipped";
  startedAt?: string;
  finishedAt?: string;
  detail?: string;
  data?: unknown;
  error?: string;
};

export type Job = {
  id: string;
  project_id: string;
  owner_id: string | null;
  kind: JobKind;
  depth: Depth;
  status: JobStatus;
  stage: string | null;
  stages: Record<string, StageState>;
  progress: number;
  message: string | null;
  budget: Record<string, number>;
  usage: Record<string, unknown>;
  params: Record<string, unknown>;
  error: string | null;
  cancel_requested: boolean;
  attempts: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  heartbeat_at?: string | null;
};

type JobRow = Record<string, any>;
const toJob = (row: JobRow): Job =>
  ({
    ...row,
    stages: json(row.stages_json, {}),
    budget: json(row.budget_json, {}),
    usage: json(row.usage_json, {}),
    params: json(row.params_json, {}),
    cancel_requested: Boolean(row.cancel_requested),
  }) as Job;

export async function getJob(id: string) {
  const row = await db.get<JobRow>("jobs", id);
  return row ? toJob(row) : null;
}
export async function listJobs(projectId: string, limit = 20) {
  return (
    await db.find<JobRow>("jobs", { project_id: projectId }, { orderBy: [["created_at", "desc"]], limit })
  ).map(toJob);
}
export async function jobEvents(jobId: string, after = 0) {
  return db.find<{ id: number; level: string; stage: string | null; message: string; created_at: string }>(
    "job_events",
    [["job_id", "==", jobId], ["id", ">", after]],
    { orderBy: ["id"], limit: 500 },
  );
}

export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "AbortError";
  }
}
/** Thrown inside a run when its time slice is over; the job resumes on the next advance. */
class YieldSignal extends Error {
  constructor() {
    super("Yield");
    this.name = "YieldSignal";
  }
}

export type JobContext = {
  job: Job;
  signal: AbortSignal;
  log: (message: string, level?: "info" | "warn" | "error") => void;
  progress: (fraction: number, message?: string) => void;
  /** Runs a stage once; a stage completed in an earlier attempt or slice returns its stored data. */
  stage: <T>(
    name: string,
    fn: () => Promise<T>,
    options?: { optional?: boolean },
  ) => Promise<T | undefined>;
  setUsage: (patch: Record<string, unknown>) => void;
  bump: (key: string, by?: number) => number;
};

type Handler = (
  ctx: JobContext,
) => Promise<{ partial?: boolean; message?: string } | void>;
const handlers: Map<JobKind, Handler> = ((
  globalThis as unknown as { __jobHandlers?: Map<JobKind, Handler> }
).__jobHandlers ??= new Map());
export const registerHandler = (kind: JobKind, handler: Handler) =>
  handlers.set(kind, handler);

/** Usage action charged for a job kind. */
const chargeFor = (kind: JobKind, depth: Depth) =>
  kind === "discovery"
    ? depth
    : kind === "challenge"
      ? "validation"
      : kind === "monitor"
        ? "monitor_run"
        : null;

export async function enqueueJob(input: {
  projectId: string;
  ownerId: string | null;
  ipHash?: string | null;
  kind: JobKind;
  depth: Depth;
  params?: Record<string, unknown>;
  idempotencyKey: string;
  plan?: string;
  charge?: boolean;
}): Promise<Job> {
  const keyId = keyOf(input.idempotencyKey);
  const existing = await db.get<{ job_id: string }>("job_keys", keyId, { parent: input.projectId });
  if (existing) {
    const job = await getJob(existing.job_id);
    if (job) return job;
  }
  const active = input.ownerId
    ? await db.count("jobs", { owner_id: input.ownerId, status: ["queued", "running"] })
    : 0;
  const limit = planOf(input.plan).concurrentJobs;
  if (input.ownerId && active >= limit)
    throw new HttpError(
      429,
      `Your plan runs ${limit} job${limit === 1 ? "" : "s"} at a time. Wait for the running job to finish or cancel it.`,
      "quota",
    );
  const id = newId();
  // Claim the idempotency key first: a concurrent duplicate request returns the winner's job.
  if (!(await db.create("job_keys", keyId, { project_id: input.projectId, job_id: id, key: input.idempotencyKey, created_at: now() }))) {
    const winner = await db.get<{ job_id: string }>("job_keys", keyId, { parent: input.projectId });
    const job = winner ? await getJob(winner.job_id) : null;
    if (job) return job;
  }
  const action =
    input.charge === false ? null : chargeFor(input.kind, input.depth);
  // Reserve before the job exists; a quota failure leaves nothing behind.
  if (action) {
    try {
      await reserve({
        userId: input.ownerId,
        ipHash: input.ownerId ? null : input.ipHash,
        action,
        idempotencyKey: `job:${id}`,
        jobId: id,
      });
    } catch (error) {
      await db.remove("job_keys", keyId);
      throw error;
    }
  }
  await db.set("jobs", id, {
    project_id: input.projectId,
    owner_id: input.ownerId,
    kind: input.kind,
    depth: input.depth,
    status: "queued",
    params_json: JSON.stringify(input.params ?? {}),
    idempotency_key: input.idempotencyKey,
    created_at: now(),
    updated_at: now(),
    message: "Waiting to start",
  });
  await event(id, input.projectId, "info", null, `Queued ${input.kind} (${input.depth})`);
  kick(id);
  return (await getJob(id))!;
}

export async function requestCancel(jobId: string) {
  const job = await getJob(jobId);
  if (!job || !["queued", "running"].includes(job.status)) return job;
  await db.update("jobs", jobId, { cancel_requested: 1, updated_at: now() });
  // Nobody is running it (queued, or paused between slices): finish it here.
  if (job.status === "queued" || !leaseHeld(job))
    await finish({ ...job, cancel_requested: true }, "cancelled", job.status === "queued" ? "Cancelled before it started" : "Cancelled. Results found so far are kept.");
  return getJob(jobId);
}

/** Retry a failed, partial or cancelled job: completed stages are kept, failed ones run again. */
export async function retryJob(jobId: string) {
  const job = await getJob(jobId);
  if (!job || !["failed", "cancelled", "partial"].includes(job.status))
    throw new HttpError(
      409,
      "Only failed, partial or cancelled jobs can be retried.",
    );
  const stages = Object.fromEntries(
    Object.entries(job.stages).map(([name, state]) => [
      name,
      state.status === "done" ? state : { status: "pending" as const },
    ]),
  );
  const action = chargeFor(job.kind, job.depth);
  if (action)
    await reserve({
      userId: job.owner_id,
      ipHash: job.owner_id ? null : "retry",
      action,
      idempotencyKey: `job:${job.id}:retry:${job.attempts}`,
      jobId: job.id,
    });
  await db.update("jobs", jobId, {
    status: "queued",
    cancel_requested: 0,
    error: null,
    stages_json: JSON.stringify(stages),
    message: "Queued for retry",
    finished_at: null,
    heartbeat_at: null,
    updated_at: now(),
  });
  await event(jobId, job.project_id, "info", null, "Retry requested");
  kick(jobId);
  return (await getJob(jobId))!;
}

async function event(
  jobId: string,
  projectId: string,
  level: string,
  stage: string | null,
  message: string,
) {
  const id = seq();
  await db.set("job_events", String(id), {
    id,
    job_id: jobId,
    project_id: projectId,
    level,
    stage,
    message: message.slice(0, 500),
    created_at: now(),
  });
}

async function finish(job: Job, status: JobStatus, message: string, error?: string) {
  const fresh = (await getJob(job.id)) ?? job;
  await db.update("jobs", job.id, {
    status,
    message,
    error: error ?? null,
    finished_at: now(),
    updated_at: now(),
    heartbeat_at: null,
    ...(status === "succeeded" ? { progress: 1 } : {}),
  });
  await event(job.id, job.project_id, status === "failed" ? "error" : "info", null, message);
  // Reconcile usage: completed work is charged, a job that produced nothing is released.
  const stages = Object.values(fresh.stages);
  const done = stages.filter((s) => s.status === "done").length;
  const keys = await jobReservations(job.id);
  for (const key of keys) {
    if (status === "succeeded" || status === "partial")
      await commit(key.idempotency_key);
    else if (done === 0) await release(key.idempotency_key);
    else
      await commit(
        key.idempotency_key,
        key.reserved * (done / Math.max(stages.length, 1)),
      );
  }
}

// ------------------------------------------------------------------ stage results

/** Large stage results are split across parts so each document stays small. */
const PART = 700_000;
async function saveStageData(job: Job, name: string, data: unknown) {
  const text = JSON.stringify(data ?? null);
  const parts = Math.max(1, Math.ceil(text.length / PART));
  for (let i = 0; i < parts; i++)
    await db.set("job_stages", keyOf(job.id, name, i), {
      job_id: job.id,
      project_id: job.project_id,
      name,
      part: i,
      parts,
      data_json: text.slice(i * PART, (i + 1) * PART),
    });
}
async function loadStageData(jobId: string, name: string): Promise<unknown> {
  const first = await db.get<{ parts: number; data_json: string }>("job_stages", keyOf(jobId, name, 0));
  if (!first) return undefined;
  let text = first.data_json;
  for (let i = 1; i < first.parts; i++)
    text += (await db.get<{ data_json: string }>("job_stages", keyOf(jobId, name, i)))?.data_json ?? "";
  return json(text, undefined);
}

// ------------------------------------------------------------------ runner

const LEASE_MS = 45_000;
const HEARTBEAT_MS = 5_000;
/** How long one advance keeps starting new stages. A stage that has started always runs to its end. */
const SLICE_MS = Number(process.env.JOB_SLICE_MS || 20_000);

const leaseHeld = (job: { heartbeat_at?: string | null }) =>
  Boolean(job.heartbeat_at && Date.parse(job.heartbeat_at) > Date.now() - LEASE_MS);

const running = new Set<string>();

/**
 * Runs one time slice of a job if nobody else holds it. Returns the job as it stands afterwards.
 * Safe to call any number of times concurrently: the lease admits one runner.
 */
export async function advanceJob(jobId: string, options: { sliceMs?: number } = {}): Promise<Job | null> {
  if (running.has(jobId)) return getJob(jobId);
  const owner = newId();
  const claim = await db
    .transaction(async (t) => {
      const row = await t.get<JobRow>("jobs", jobId);
      if (!row) return null;
      const fresh = row.status === "queued";
      const resumable = row.status === "running" && !leaseHeld(row);
      if (!fresh && !resumable) return null;
      if (row.cancel_requested) return { row, cancelled: true };
      t.update("jobs", jobId, {
        status: "running",
        heartbeat_at: now(),
        lease_owner: owner,
        started_at: row.started_at ?? now(),
        updated_at: now(),
        ...(fresh ? { attempts: Number(row.attempts ?? 0) + 1 } : {}),
      });
      // A lease that expired while held (not released by a yield) means the runner died mid-stage.
      return { row, crashed: resumable && Boolean(row.heartbeat_at), cancelled: false };
    })
    .catch(() => null);
  if (!claim) return getJob(jobId);
  if (claim.cancelled) {
    await finish(toJob(claim.row), "cancelled", "Cancelled. Results found so far are kept.");
    return getJob(jobId);
  }
  if (claim.crashed)
    await event(jobId, claim.row.project_id, "warn", null, "Resuming after an interruption; completed stages are kept");
  running.add(jobId);
  try {
    await execute(jobId, owner, Date.now() + (options.sliceMs ?? SLICE_MS));
  } finally {
    running.delete(jobId);
  }
  return getJob(jobId);
}

async function execute(jobId: string, owner: string, deadline: number) {
  const job = (await getJob(jobId))!;
  const handler = handlers.get(job.kind);
  if (!handler)
    return finish(job, "failed", `No handler for ${job.kind}`, "no_handler");
  const controller = new AbortController();

  // Context writes are fire-and-forget for handlers; they are applied in order and awaited at
  // every stage boundary and before the run ends.
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (write: () => Promise<unknown>) => {
    chain = chain.then(write).then(
      () => undefined,
      (error) => console.error(JSON.stringify({ level: "warn", at: "job-write", job: jobId, message: (error as Error)?.message?.slice(0, 200) })),
    );
  };
  const flush = () => chain;

  const ticker = setInterval(() => {
    enqueue(async () => {
      const row = await db.get<JobRow>("jobs", jobId);
      if (row?.cancel_requested) controller.abort(new CancelledError());
      if (row?.lease_owner === owner) await db.update("jobs", jobId, { heartbeat_at: now() });
    });
  }, HEARTBEAT_MS);

  const stages = { ...job.stages };
  const usage = { ...job.usage } as Record<string, unknown>;
  let startedThisSlice = 0;
  const saveStages = () =>
    enqueue(() => db.update("jobs", jobId, { stages_json: JSON.stringify(stripData(stages)), updated_at: now() }));

  const ctx: JobContext = {
    job,
    signal: controller.signal,
    log: (message, level = "info") => {
      const stage = ctx.job.stage;
      enqueue(() => event(jobId, job.project_id, level, stage, message));
    },
    progress: (fraction, message) =>
      enqueue(() =>
        db.update("jobs", jobId, {
          progress: Math.max(0, Math.min(1, fraction)),
          ...(message != null ? { message } : {}),
          updated_at: now(),
        }),
      ),
    setUsage: (patch) => {
      Object.assign(usage, patch);
      Object.assign(job.usage, patch);
      const snapshot = JSON.stringify(usage);
      enqueue(() => db.update("jobs", jobId, { usage_json: snapshot }));
    },
    bump: (key, by = 1) => {
      const value = Number(usage[key] ?? 0) + by;
      ctx.setUsage({ [key]: value });
      return value;
    },
    stage: async (name, fn, options = {}) => {
      if (stages[name]?.status === "done") return (await loadStageData(jobId, name)) as never;
      controller.signal.throwIfAborted();
      // Out of time: pause here and continue on the next advance (always make progress first).
      if (startedThisSlice > 0 && Date.now() >= deadline) throw new YieldSignal();
      startedThisSlice++;
      ctx.job.stage = name;
      stages[name] = { status: "running", startedAt: now() };
      enqueue(() => db.update("jobs", jobId, { stage: name }));
      saveStages();
      enqueue(() => event(jobId, job.project_id, "info", name, `Started ${name}`));
      await flush();
      try {
        const data = await fn();
        await saveStageData(job, name, data);
        stages[name] = { ...stages[name], status: "done", finishedAt: now() };
        saveStages();
        await flush();
        return data;
      } catch (error) {
        if ((error as Error)?.name === "AbortError" || controller.signal.aborted) throw error;
        stages[name] = {
          ...stages[name],
          status: "failed",
          finishedAt: now(),
          error: (error as Error)?.message?.slice(0, 300),
        };
        saveStages();
        enqueue(() => event(jobId, job.project_id, "error", name, `${name} failed: ${(error as Error)?.message?.slice(0, 300)}`));
        await flush();
        if (options.optional) return undefined;
        throw error;
      }
    },
  };

  try {
    const result = await handler(ctx);
    await flush();
    const failedStages = Object.entries(stages)
      .filter(([, s]) => s.status === "failed")
      .map(([n]) => n);
    if (result?.partial || failedStages.length)
      await finish(
        (await getJob(jobId))!,
        "partial",
        result?.message ?? `Finished with problems in: ${failedStages.join(", ")}`,
      );
    else await finish((await getJob(jobId))!, "succeeded", result?.message ?? "Finished");
  } catch (error) {
    await flush();
    if (error instanceof YieldSignal) {
      // Release the lease so the next advance resumes immediately.
      await db.update("jobs", jobId, { heartbeat_at: null, lease_owner: null, updated_at: now() });
    } else if ((error as Error)?.name === "AbortError" || controller.signal.aborted)
      await finish((await getJob(jobId))!, "cancelled", "Cancelled. Results found so far are kept.");
    else {
      reportError(error, { at: "job", job: jobId, kind: job.kind, stage: ctx.job.stage ?? undefined });
      await finish(
        (await getJob(jobId))!,
        "failed",
        `Failed: ${(error as Error)?.message?.slice(0, 200) ?? "unknown error"}`,
        (error as Error)?.message?.slice(0, 500),
      );
    }
  } finally {
    clearInterval(ticker);
    await flush();
  }
}

const stripData = (stages: Record<string, StageState>) =>
  Object.fromEntries(Object.entries(stages).map(([name, { data: _data, ...rest }]) => [name, rest]));

// ------------------------------------------------------------------ background triggers

/** Runs `promise` after the response; the Node server process keeps it alive. */
export function background(promise: Promise<unknown>) {
  void promise.catch((error) => {
    console.error(JSON.stringify({ level: "error", at: "background", message: (error as Error)?.message?.slice(0, 300) }));
    reportError(error, { at: "background" });
  });
}

/** Starts a slice of a job in the background (after enqueue or retry). */
export function kick(jobId: string) {
  if (process.env.JOBS_MANUAL === "1") return;
  background(advanceJob(jobId));
}

let lastPump = 0;
/**
 * Advances a few unattended jobs (queued, or paused with no browser driving them). Throttled per
 * isolate; called opportunistically by API traffic. `periodic` runs scheduled work (monitors) first.
 */
export function pumpJobs(periodic?: () => Promise<unknown>) {
  if (process.env.JOBS_MANUAL === "1" || Date.now() - lastPump < 15_000) return;
  lastPump = Date.now();
  background(
    (async () => {
      if (periodic) await periodic().catch(() => undefined);
      const candidates = (
        await db.find<JobRow>("jobs", { status: ["queued", "running"] }, { select: ["status", "heartbeat_at", "created_at"] })
      )
        .filter((j) => j.status === "queued" || !leaseHeld(j))
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
        .slice(0, 2);
      await Promise.all(candidates.map((j) => advanceJob(j.id)));
    })(),
  );
}

/**
 * Runs unattended jobs inside the current request until `budgetMs` is spent (used by the Cloud
 * Functions driver via /api/internal/jobs). With `jobId`, drives only that job. Each loop advances
 * every runnable job by one slice; jobs a browser is already driving are skipped by the lease.
 * Returns how many slices ran and whether runnable work remains.
 */
export async function runPendingJobs(options: { budgetMs: number; jobId?: string; parallel?: number }) {
  const until = Date.now() + options.budgetMs;
  let slices = 0;
  for (;;) {
    const runnable = options.jobId
      ? [await db.get<JobRow>("jobs", options.jobId)].filter((j): j is JobRow => Boolean(j))
      : await db.find<JobRow>("jobs", { status: ["queued", "running"] }, { select: ["status", "heartbeat_at", "created_at"] });
    const next = runnable
      .filter((j) => j.status === "queued" || (j.status === "running" && !leaseHeld(j)))
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      .slice(0, options.parallel ?? 3);
    if (!next.length) return { slices, remaining: false };
    if (Date.now() >= until) return { slices, remaining: true };
    // A slice starts new stages for up to SLICE_MS but never past the caller's budget.
    const sliceMs = Math.max(0, Math.min(SLICE_MS, until - Date.now()));
    await Promise.all(next.map((j) => advanceJob(j.id, { sliceMs })));
    slices += next.length;
  }
}

/** Tests: run queued and paused jobs to completion. */
export async function drainForTests() {
  for (;;) {
    const next = (
      await db.find<JobRow>("jobs", { status: ["queued", "running"] }, { orderBy: ["created_at"] })
    ).find((j) => j.status === "queued" || !leaseHeld(j));
    if (!next) return;
    await advanceJob(next.id, { sliceMs: Number.POSITIVE_INFINITY });
  }
}
