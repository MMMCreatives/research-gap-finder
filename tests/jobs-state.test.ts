import { beforeEach, expect, it } from "vitest";
import { db, resetDbForTests } from "@/lib/server/db";
import { createUser } from "@/lib/server/auth";
import { createProject } from "@/lib/server/projects";
import {
  advanceJob,
  registerHandler,
  enqueueJob,
  drainForTests,
  getJob,
  requestCancel,
} from "@/lib/server/jobs";

async function setup(email: string) {
  const user = await createUser({ name: "Fixture", email });
  const project = await createProject({
    owner: user,
    mode: "discover",
    topic: "Budget verification fixture",
    depth: "quick",
  });
  return { user, project };
}

beforeEach(() => resetDbForTests());

it("uses current usage inside a running job when enforcing budgets and partial results", async () => {
  const { user, project } = await setup("job@example.test");
  registerHandler("discovery", async (ctx) => {
    for (
      let attempt = 0;
      attempt < 3 && Number(ctx.job.usage.fulltextAttempts ?? 0) < 2;
      attempt++
    )
      ctx.bump("fulltextAttempts");
    ctx.bump("aiFailures");
    return { partial: Number(ctx.job.usage.aiFailures) > 0 };
  });
  const job = await enqueueJob({
    projectId: project.id,
    ownerId: user.id,
    kind: "discovery",
    depth: "quick",
    idempotencyKey: "job-state",
    plan: "free",
  });
  await drainForTests();
  expect(await getJob(job.id)).toMatchObject({
    status: "partial",
    usage: { fulltextAttempts: 2, aiFailures: 1 },
  });
});

/** A three-stage handler that counts how often each stage body actually runs. */
function stagedHandler(runs: Record<string, number>) {
  registerHandler("opportunity", async (ctx) => {
    const a = await ctx.stage("a", async () => {
      runs.a = (runs.a ?? 0) + 1;
      return { value: 1 };
    });
    const b = await ctx.stage("b", async () => {
      runs.b = (runs.b ?? 0) + 1;
      return { value: (a?.value ?? 0) + 1 };
    });
    await ctx.stage("c", async () => {
      runs.c = (runs.c ?? 0) + 1;
      return { value: (b?.value ?? 0) + 1 };
    });
    return { message: `total ${(a?.value ?? 0) + (b?.value ?? 0)}` };
  });
}

it("yields between stages when its slice is used up and resumes after the last completed stage", async () => {
  const { user, project } = await setup("yield@example.test");
  const runs: Record<string, number> = {};
  stagedHandler(runs);
  const job = await enqueueJob({
    projectId: project.id,
    ownerId: user.id,
    kind: "opportunity",
    depth: "quick",
    idempotencyKey: "yield-1",
    plan: "free",
  });

  // An already-expired slice runs exactly one new stage, then pauses with the lease released.
  let after = await advanceJob(job.id, { sliceMs: -1 });
  expect(after).toMatchObject({ status: "running", heartbeat_at: null });
  expect(after!.stages.a.status).toBe("done");
  expect(after!.stages.b).toBeUndefined();
  expect(runs).toEqual({ a: 1 });

  after = await advanceJob(job.id, { sliceMs: -1 });
  expect(after!.stages.b.status).toBe("done");
  expect(runs).toEqual({ a: 1, b: 1 });

  after = await advanceJob(job.id, { sliceMs: -1 });
  // Completed stages return their stored results, so the final message sees both values.
  expect(after).toMatchObject({ status: "succeeded", progress: 1, message: "total 3" });
  expect(runs).toEqual({ a: 1, b: 1, c: 1 });
  expect(after!.attempts).toBe(1);

  // Stage results live outside the job document.
  expect(await db.count("job_stages", { job_id: job.id })).toBe(3);
  // A finished job is not run again.
  await advanceJob(job.id, { sliceMs: -1 });
  expect(runs).toEqual({ a: 1, b: 1, c: 1 });
});

it("admits one runner per job when advanced concurrently", async () => {
  const { user, project } = await setup("lease@example.test");
  const runs: Record<string, number> = {};
  stagedHandler(runs);
  const job = await enqueueJob({
    projectId: project.id,
    ownerId: user.id,
    kind: "opportunity",
    depth: "quick",
    idempotencyKey: "lease-1",
    plan: "free",
  });
  await Promise.all([advanceJob(job.id), advanceJob(job.id), advanceJob(job.id)]);
  await drainForTests();
  expect(runs).toEqual({ a: 1, b: 1, c: 1 });
  expect((await getJob(job.id))!.status).toBe("succeeded");
});

it("cancels a job that is paused between slices and never runs its remaining stages", async () => {
  const { user, project } = await setup("pause@example.test");
  const runs: Record<string, number> = {};
  stagedHandler(runs);
  const job = await enqueueJob({
    projectId: project.id,
    ownerId: user.id,
    kind: "opportunity",
    depth: "quick",
    idempotencyKey: "pause-1",
    plan: "free",
  });
  await advanceJob(job.id, { sliceMs: -1 });
  expect((await getJob(job.id))!.status).toBe("running");
  expect((await requestCancel(job.id))?.status).toBe("cancelled");
  await advanceJob(job.id, { sliceMs: -1 });
  await drainForTests();
  expect(runs).toEqual({ a: 1 });
  expect((await getJob(job.id))!.status).toBe("cancelled");
});

it("returns the existing job for a repeated idempotency key", async () => {
  const { user, project } = await setup("idem@example.test");
  const input = {
    projectId: project.id,
    ownerId: user.id,
    kind: "opportunity" as const,
    depth: "quick" as const,
    idempotencyKey: "same-key",
    plan: "free",
  };
  const [a, b] = await Promise.all([enqueueJob(input), enqueueJob(input)]);
  expect(b.id).toBe(a.id);
  expect(await db.count("jobs", { project_id: project.id })).toBe(1);
});
