/**
 * Job handlers. Discovery follows the spec pipeline: scope → retrieve (adaptive, citation
 * expansion) → screen → read (legal full text) → extract → map/detect → challenge → finalize.
 * Every stage writes its results to the database, so a resumed job continues where it stopped
 * and partial results are visible while it runs.
 */
import "server-only";
import {
  evidenceMap,
  gapQuoteInText,
  proposeGaps,
  type GapPaper,
} from "@/lib/research/gapAnalysis";
import {
  aiCells,
  factsFromCells,
  ruleCells,
  type ColumnDef,
} from "@/lib/research/extraction";
import { adaptQueries, aiPlan, recoverEmptyQuery, rulePlan } from "@/lib/research/plan";
import { aiScreen, ruleScreen } from "@/lib/research/screen";
import { basisKey, describeGaps } from "@/lib/research/detect";
import { signalGaps } from "@/lib/research/signals";
import { searchSources } from "@/lib/research/sources";

import { PROVIDER_LABELS } from "@/lib/research/sources/types";
import { planOf, runCeilings } from "@/lib/plans";
import { db, keyOf, now } from "./db";
import { createComplete, emptyUsage, llmAvailable, LlmError, type LlmUsage } from "./llm";
import { registerHandler, type JobContext } from "./jobs";
import { completeSchema, schemaFor } from "@/lib/research/schemas";

import { getProjectRaw, updateProject, type Project } from "./projects";
import {
  getPaper,
  listPapers,
  readableText,
  recordSearch,
  sectionOf,
  setScreening,
  upsertPaper,
  type Paper,
} from "./papers";
import { cellsFor, ensureColumns, listColumns, saveCells } from "./matrix";
import {
  addEvidence,
  createGap,
  getGap,
  listGaps,
  recomputeGrade,
} from "./gaps";
import { challengeGap } from "./challenge";

async function planFor(project: Project) {
  if (!project.owner_id) return "free";
  const owner = await db.get<{ plan: string }>("users", project.owner_id);
  return planOf(owner?.plan).id;
}

const paperCount = (projectId: string) =>
  db.count("papers", { project_id: projectId });

function llmFor(ctx: JobContext) {
  const usage: LlmUsage = {
    ...emptyUsage(),
    ...(ctx.job.usage.llm as LlmUsage | undefined),
  };
  const complete = createComplete(usage);
  const wrapped: typeof complete = async (input) => {
    try {
      return await complete({ ...input, signal: input.signal ?? ctx.signal });
    } catch (error) {
      // No model configured is rule-only mode (logged once per run), not a failed AI step.
      if (!ctx.signal.aborted && !(error instanceof LlmError && error.code === "not_configured")) {
        ctx.bump("aiFailures");
        ctx.log(
          `AI request failed: ${(error as Error).message}. Any fallback output remains labelled.`,
          "warn",
        );
      }
      throw error;
    } finally {
      ctx.setUsage({ llm: usage });
    }
  };
  return wrapped;
}

function fullTextBudget(ctx: JobContext, max: number) {
  return () => {
    if (Number(ctx.job.usage.fulltextAttempts ?? 0) >= max) return false;
    ctx.bump("fulltextAttempts");
    return true;
  };
}

/** Papers selected for analysis: included, ranked by relevance, up to the run ceiling. */
async function analysisSet(projectId: string, limit: number): Promise<Paper[]> {
  // relevance DESC puts NULLs last (SQL: ORDER BY (relevance IS NULL), relevance DESC, ref).
  const ids = await db.find<{ id: string }>(
    "papers",
    { project_id: projectId, screening: "included" },
    { select: ["relevance", "ref"], orderBy: [["relevance", "desc"], "ref"], limit },
  );
  const papers = await Promise.all(ids.map((r) => getPaper(r.id)));
  return papers.filter((p): p is Paper => Boolean(p));
}

async function extractPapers(
  ctx: JobContext,
  project: Project,
  papers: Paper[],
  columns: ColumnDef[],
  force = false,
) {
  const complete = llmFor(ctx);
  const ai = llmAvailable();
  const done = new Set(
    force
      ? []
      : (
          await cellsFor(
            project.id,
            papers.map((p) => p.id),
          )
        )
          .filter((c) => c.status !== "error" && c.status !== "not_extracted")
          .map((c) => `${c.paper_id}:${c.column_key}`),
  );
  let index = 0,
    count = 0;
  const work = async () => {
    for (;;) {
      const paper = papers[index++];
      if (!paper) return;
      ctx.signal.throwIfAborted();
      const needed = columns.filter((c) => !done.has(`${paper.id}:${c.key}`));
      if (!needed.length) continue;
      const readable = await readableText(paper);
      const input = {
        id: paper.id,
        title: paper.title,
        text: readable.text,
        basis:
          readable.basis === "full_text"
            ? ("full_text" as const)
            : ("abstract" as const),
      };
      const results = ai
        ? await aiCells(complete, input, needed, ctx.signal)
        : ruleCells(input, needed);
      await saveCells(
        project.id,
        paper.id,
        results.map((r) => ({
          ...r,
          section: r.quote ? sectionOf(readable.sections, r.quote) : null,
        })),
        readable.basis,
      );
      count += 1;
      if (count % 5 === 0)
        ctx.log(`Extracted ${count} of ${papers.length} papers`);
    }
  };
  await Promise.all(Array.from({ length: ai ? 3 : 1 }, work));
  return count;
}

registerHandler("discovery", async (ctx) => {
  const project = (await getProjectRaw(ctx.job.project_id))!;
  const plan = await planFor(project);
  const ceilings = runCeilings(ctx.job.depth, plan);
  const complete = llmFor(ctx);
  const ai = llmAvailable();
  const searchCap =
    ceilings.queries +
    Math.min(
      ceilings.candidates * ceilings.validationSearches,
      ceilings.queries * 3,
    );
  const takeFullText = fullTextBudget(ctx, ceilings.fullTextMax);
  ctx.setUsage({ ai, plan, ceilings, searchCap });
  if (!ai)
    ctx.log(
      "AI is not configured: running rule-only mode (no AI screening, extraction or judgments).",
      "warn",
    );
  await updateProject(project.id, { status: "running" });
  const takeSearch = () => {
    const used = Number(ctx.job.usage.searches ?? 0);
    if (used >= searchCap) return false;
    ctx.bump("searches");
    ctx.job.usage.searches = used + 1;
    return true;
  };

  // 1. Scope
  await ctx.stage("scope", async () => {
    ctx.progress(0.03, "Planning the search");
    const current = (await getProjectRaw(project.id))!;
    if (current.scope.plannedBy === "user" && current.scope.queries.length)
      return { plannedBy: "user", queries: current.scope.queries.length };
    const input = {
      topic: current.topic,
      objective: current.objective,
      mode: current.mode,
      population: current.scope.population,
      region: current.scope.region,
      methodology: current.scope.methodology,
      discipline: current.discipline,
    };
    const initialQueries =
      ctx.job.depth === "quick"
        ? ceilings.queries
        : Math.max(2, ceilings.queries - 3);
    const planned = ai
      ? await aiPlan(complete, input, initialQueries, ctx.signal)
      : rulePlan(current.topic, input, initialQueries);
    await updateProject(project.id, {
      discipline: current.discipline || planned.discipline,
      scope: {
        ...current.scope,
        facets: planned.facets,
        synonyms: planned.synonyms,
        queries: planned.queries,
        inclusion: current.scope.inclusion.length
          ? current.scope.inclusion
          : planned.inclusion,
        exclusion: current.scope.exclusion.length
          ? current.scope.exclusion
          : planned.exclusion,
        plannedBy: planned.plannedBy,
        plannedAt: now(),
      },
    });
    ctx.log(
      `Search plan: ${planned.queries.length} queries (${planned.plannedBy === "ai" ? "AI-drafted" : "rule-based"})`,
    );
    return { plannedBy: planned.plannedBy, queries: planned.queries.length };
  });

  // 2–3. Retrieve and deduplicate
  await ctx.stage("retrieve", async () => {
    if (project.mode === "collection") {
      const n = await paperCount(project.id);
      if (!n)
        throw new Error(
          "Add PDFs or import a bibliography before analyzing a collection.",
        );
      return {
        papers: n,
        queries: 0,
        scope:
          "Your supplied collection; external searches run only when challenging candidates.",
      };
    }
    const scoped = (await getProjectRaw(project.id))!;
    const groups = scoped.scope.groups.length
      ? scoped.scope.groups
      : ["papers" as const];
    const filters = {
      fromYear: scoped.scope.fromYear ?? undefined,
      toYear: scoped.scope.toYear ?? undefined,
    };
    const ran = new Set(
      (
        await db.find<{ query: string }>(
          "searches",
          { project_id: project.id, job_id: ctx.job.id, purpose: "discovery" },
          { select: ["query"] },
        )
      ).map((r) => r.query),
    );
    // Running total instead of a COUNT per merged paper.
    let total = await paperCount(project.id);
    const perQuery = Math.max(
      10,
      Math.min(
        50,
        Math.ceil(ceilings.screened / Math.max(1, scoped.scope.queries.length)),
      ),
    );
    const runQuery = async (
      query: string,
      purpose: string,
      recovery: { attempt: number; tried: string[] } = { attempt: 0, tried: [] },
    ): Promise<void> => {
      if (ran.has(query)) return;
      if (!takeSearch()) return;
      ran.add(query);
      const result = await searchSources({
        query,
        groups,
        limit: perQuery,
        filters,
      });
      let fresh = 0;
      const searchIds = new Map<string, string>();
      for (const r of result.runs) {
        searchIds.set(
          r.provider,
          await recordSearch({
            projectId: project.id,
            jobId: ctx.job.id,
            purpose,
            query,
            provider: r.provider,
            filters,
            found: r.count,
            newPapers: 0,
            status: r.status,
            error: r.error,
          }),
        );
        if (r.status === "failed")
          ctx.log(
            `${PROVIDER_LABELS[r.provider]} failed for "${query.slice(0, 50)}": ${r.error}`,
            "warn",
          );
      }
      const contributed = new Map<string, number>();
      for (const paper of result.papers) {
        if (total >= ceilings.screened) break;
        for (const provider of paper.providers) {
          const sid = searchIds.get(provider);
          if (!sid) continue;
          const result = await upsertPaper(project.id, paper, {
            search_id: sid,
            query,
            provider,
            purpose,
          });
          if (result.isNew) {
            fresh++;
            total++;
            contributed.set(provider, (contributed.get(provider) ?? 0) + 1);
          }
        }
      }
      for (const [provider, sid] of searchIds)
        await db.update("searches", sid, {
          new_papers: contributed.get(provider) ?? 0,
        });
      ctx.log(
        `"${query.slice(0, 60)}": ${result.papers.length} merged results, ${fresh} new`,
      );
      // Nothing matched although a source answered: up to two checked recovery queries.
      if (
        ai &&
        !result.papers.length &&
        result.runs.some((r) => r.status === "ok") &&
        recovery.attempt < 2
      ) {
        const tried = [...recovery.tried, query];
        const next = await recoverEmptyQuery(
          complete,
          {
            topic: scoped.topic,
            facets: scoped.scope.facets,
            inclusion: scoped.scope.inclusion,
          },
          query,
          [...ran],
          ctx.signal,
        );
        if (!next) {
          ctx.log(
            `No recovery query for "${query.slice(0, 60)}" kept the topic's core concepts; the empty result stands.`,
            "warn",
          );
          return;
        }
        ctx.log(
          `Recovering empty search with "${next.query.slice(0, 60)}"${next.rationale ? `: ${next.rationale}` : ""}`,
        );
        await runQuery(next.query, purpose, {
          attempt: recovery.attempt + 1,
          tried,
        });
      }
    };
    for (const [i, query] of scoped.scope.queries.entries()) {
      ctx.signal.throwIfAborted();
      ctx.progress(
        0.05 + 0.2 * (i / Math.max(1, scoped.scope.queries.length)),
        `Searching (${i + 1}/${scoped.scope.queries.length})`,
      );
      await runQuery(query, "discovery");
    }
    // Adaptive retrieval: learn terminology from what was found (Deep and Comprehensive).
    if (ai && ctx.job.depth !== "quick") {
      const titles = (await listPapers(project.id, { limit: 40 })).papers.map(
        (p) => p.title,
      );
      const extra = await adaptQueries(
        complete,
        scoped.topic,
        [...ran],
        titles,
        Math.min(5, Math.max(0, ceilings.queries - ran.size)),
        ctx.signal,
      );
      for (const query of extra) await runQuery(query, "discovery");
    }
    total = await paperCount(project.id);
    if (!total)
      throw new Error(
        "No papers were found. Try broader or different words, or check that the sources are reachable.",
      );
    return { papers: total, queries: ran.size };
  });

  // 4. Screen (+ citation expansion for Deep and Comprehensive)
  const screenAll = async () => {
    const scoped = (await getProjectRaw(project.id))!;
    const pendingIds = await db.find<{ id: string }>(
      "papers",
      [
        ["project_id", "==", project.id],
        ["screening", "==", "pending"],
        ["screen_actor", "in", [null, "engine"]],
      ],
      { select: ["id"] },
    );
    const pending = (
      await Promise.all(pendingIds.map((r) => getPaper(r.id)))
    ).filter((p): p is Paper => Boolean(p));
    const input = {
      topic: scoped.topic,
      inclusion: scoped.scope.inclusion,
      exclusion: scoped.scope.exclusion,
    };
    const decisions = ai
      ? await aiScreen(
          complete,
          input,
          pending,
          scoped.scope.facets,
          ctx.signal,
        )
      : ruleScreen(scoped.topic, scoped.scope.facets, pending);
    for (const d of decisions)
      await setScreening(d.id, d.decision, d.reason, "engine", d.relevance);
    return decisions.length;
  };
  await ctx.stage("screen", async () => {
    ctx.progress(0.3, "Screening titles and abstracts");
    const screened = await screenAll();
    const included = await db.count("papers", {
      project_id: project.id,
      screening: "included",
    });
    if (!included)
      throw new Error(
        "No paper passed screening. Review the excluded papers or broaden the inclusion criteria.",
      );
    return { screened, included };
  });

  // 5. Full text: the Open Source Edition reads abstracts and the PDFs you upload.
  await ctx.stage("read", async () => ({ read: 0, note: "Quick runs read abstracts and your uploaded PDFs." }), { optional: true });
  await ctx.stage("extract", async () => {
    ctx.progress(0.5, "Extracting evidence");
    await ensureColumns(project.id);
    const preset = completeSchema(schemaFor(project.discipline));
    for (const [i, c] of preset.entries())
      // INSERT OR IGNORE: an existing column (builtin or user-defined) keeps its definition.
      await db.create("matrix_columns", keyOf(project.id, c.key), {
        project_id: project.id,
        key: c.key,
        label: c.label,
        instruction: c.instruction,
        builtin: 1,
        position: i,
        created_at: now(),
      });
    const columns = await listColumns(project.id);
    const papers = await analysisSet(project.id, ceilings.analyzed);
    const count = await extractPapers(ctx, project, papers, columns);
    return { papers: count, analyzed: papers.length };
  });

  // 7–8. Map and detect gaps
  await ctx.stage("detect", async () => {
    ctx.progress(0.65, "Mapping evidence and detecting gaps");
    const scoped = (await getProjectRaw(project.id))!;
    const papers = await analysisSet(project.id, ceilings.analyzed);
    const cells = await cellsFor(
      project.id,
      papers.map((p) => p.id),
    );
    const byPaper = new Map<
      string,
      Map<
        string,
        { value: string | null; quote: string | null; status: string }
      >
    >();
    for (const cell of cells) {
      const m = byPaper.get(cell.paper_id) ?? new Map();
      m.set(cell.column_key, cell);
      byPaper.set(cell.paper_id, m);
    }
    const sample: GapPaper[] = [];
    const refs = new Map<number, string>();
    const paperByN = new Map<number, Paper>();
    for (const [i, paper] of papers.entries()) {
      const readable = await readableText(paper);
      if (!readable.text) continue;
      const n = i + 1;
      sample.push({
        n,
        id: paper.id,
        title: paper.title,
        year: paper.year,
        text: readable.text,
        basis: readable.basis === "full_text" ? "full_text" : "abstract",
      });
      refs.set(n, paper.ref);
      paperByN.set(n, paper);
    }
    const facts = sample.map((p) => {
      const paper = paperByN.get(p.n)!;
      return factsFromCells(p.n, byPaper.get(p.id) ?? new Map(), {
        year: paper.year,
        preprint: paper.is_preprint,
        fields: paper.fields,
        basis: p.basis,
      });
    });
    const map = evidenceMap(facts);
    const created: string[] = [];
    const existing = new Set(
      (await listGaps(project.id, { view: "all_including_closed" })).map((g) =>
        basisKey(g.basis ?? g.statement),
      ),
    );

    // A user's own statement (validate / novelty modes) becomes a gap to challenge.
    if (
      (scoped.mode === "validate" || scoped.mode === "novelty") &&
      scoped.statement &&
      !existing.has(basisKey(scoped.statement))
    ) {
      const gap = await createGap(
        project.id,
        {
          title:
            scoped.mode === "novelty"
              ? `Proposed study: ${scoped.statement.slice(0, 120)}`
              : scoped.statement.slice(0, 160),
          statement: scoped.statement,
          origin: "user",
          types: ["knowledge"],
          conditions: ["insufficient"],
          basis: scoped.statement,
          unresolved: scoped.statement,
          boundaries:
            "Your statement, checked against the papers retrieved in this project.",
          checks: [],
        },
        "user",
        scoped.mode === "novelty"
          ? "Proposed study submitted for a novelty check"
          : "Gap submitted for validation",
      );
      created.push(gap.id);
      existing.add(basisKey(scoped.statement));
    }

    // Rule-based signals (geographical, theoretical, measurement, replication, longitudinal,
    // practical, interdisciplinary, emerging) share the candidate ceiling with model proposals:
    // up to half the slots are reserved for signals, and unused slots go back to proposals.
    const checkCount = Math.max(2, Math.min(ceilings.validationSearches, 3));
    const signals = sample.length
      ? signalGaps(scoped.topic, facts, { checks: checkCount }).filter(
          (s) => !existing.has(basisKey(s.basis)),
        )
      : [];
    const reserved = Math.min(
      signals.length,
      Math.max(1, Math.floor(ceilings.candidates / 2)),
    );
    const proposed = sample.length
      ? await proposeGaps(
          complete,
          scoped.topic,
          sample,
          facts,
          map,
          ctx.signal,
          {
            min: 0,
            max: Math.max(1, ceilings.candidates - reserved),
            checks: checkCount,
          },
        )
      : [];
    const candidates = [
      ...proposed,
      ...signals.slice(0, Math.max(0, ceilings.candidates - proposed.length)),
    ];
    const described = await describeGaps(
      complete,
      { topic: scoped.topic, mode: scoped.mode, candidates, refs },
      ctx.signal,
    );
    for (const d of described) {
      const key = basisKey(d.candidate.basis);
      if (existing.has(key)) continue;
      existing.add(key);
      const gap = await createGap(
        project.id,
        {
          title: d.title,
          statement: d.statement,
          origin: d.origin,
          types: d.types,
          conditions: d.conditions,
          emerging: d.types.includes("emerging"),
          known: d.known,
          unresolved: d.unresolved,
          why_matters: d.why_matters,
          blocks: d.blocks,
          boundaries: d.boundaries,
          basis: d.candidate.basis,
          checks: d.candidate.checks,
        },
        "engine",
        `Detected from ${d.candidate.sources.map((n) => refs.get(n)).join(", ")} (${d.describedBy === "ai" ? "AI-described" : "rule-based"})`,
      );
      for (const n of d.candidate.sources) {
        const paper = paperByN.get(n);
        if (!paper) continue;
        const readable = await readableText(paper);
        const isQuote = gapQuoteInText(d.candidate.basis, readable.text);
        await addEvidence(gap.id, {
          paper_id: paper.id,
          relation: "supporting",
          quote: isQuote ? d.candidate.basis : null,
          section: isQuote
            ? sectionOf(readable.sections, d.candidate.basis)
            : null,
          basis: readable.basis === "full_text" ? "full_text" : "abstract",
          origin: d.origin === "author_stated" ? "author_stated" : "ai",
          note: isQuote ? null : `Coverage count: ${d.candidate.basis}`,
          validation_id: null,
        });
      }
      await recomputeGrade(gap.id);
      created.push(gap.id);
    }
    ctx.log(
      `${created.length} gap candidate${created.length === 1 ? "" : "s"} recorded from ${sample.length} readable papers`,
    );
    return {
      created,
      sample: sample.length,
      map: { total: map.total, dominance: map.dominance },
    };
  });

  // 9. Challenge
  await ctx.stage(
    "challenge",
    async () => {
      const toCheck = (await listGaps(project.id))
        .filter((g) => g.status === "candidate")
        .slice(0, ceilings.candidates);
      for (const [i, gap] of toCheck.entries()) {
        ctx.signal.throwIfAborted();
        ctx.progress(
          0.72 + 0.25 * (i / Math.max(1, toCheck.length)),
          `Challenging ${gap.code} (${i + 1}/${toCheck.length})`,
        );
        const updated = await challengeGap(gap.id, {
          complete,
          ceilings,
          jobId: ctx.job.id,
          signal: ctx.signal,
          log: ctx.log,
          takeSearch,
          takeFullText,
          onFullText: () => ctx.bump("fulltext"),
        });
        ctx.log(`${updated.code}: ${updated.status.replace("_", " ")}`);
      }
      return { challenged: toCheck.length };
    },
    { optional: true },
  );

  await ctx.stage("finalize", async () => {
    const gaps = await listGaps(project.id, { view: "all_including_closed" });
    for (const gap of gaps) await recomputeGrade(gap.id);
    await updateProject(project.id, { status: "ready" });
    return { gaps: gaps.length };
  });
  const gapCount = await db.count("gaps", { project_id: project.id });
  return {
    partial: Number(ctx.job.usage.aiFailures ?? 0) > 0,
    message: `Finished: ${gapCount} gap records. Review the evidence before relying on them.`,
  };
});

registerHandler("challenge", async (ctx) => {
  const gapId = String(ctx.job.params.gapId);
  const gap = await getGap(gapId);
  if (!gap) throw new Error("Gap not found");
  const project = (await getProjectRaw(gap.project_id))!;
  const ceilings = runCeilings(ctx.job.depth, await planFor(project));
  const complete = llmFor(ctx);
  await ctx.stage("challenge", async () => {
    const rounds =
      (await db.count("gap_validations", { gap_id: gapId })) + 1;
    const updated = await challengeGap(
      gapId,
      {
        complete,
        ceilings,
        jobId: ctx.job.id,
        signal: ctx.signal,
        log: ctx.log,
        sensitivity: !!ctx.job.params.sensitivity,
        takeFullText: fullTextBudget(ctx, ceilings.fullTextMax),
        onFullText: () => ctx.bump("fulltext"),
      },
      rounds,
    );
    return { status: updated.status };
  });
});

registerHandler("extract", async (ctx) => {
  const project = (await getProjectRaw(ctx.job.project_id))!;
  const paperIds = (ctx.job.params.paperIds as string[] | undefined) ?? [];
  const columnKeys = ctx.job.params.columnKeys as string[] | undefined;
  await ctx.stage("extract", async () => {
    const columns = (await listColumns(project.id)).filter(
      (c) => !columnKeys || columnKeys.includes(c.key),
    );
    const papers = (
      await Promise.all(paperIds.map((id) => getPaper(id)))
    ).filter((p): p is Paper => Boolean(p && p.project_id === project.id));
    const count = await extractPapers(
      ctx,
      project,
      papers,
      columns,
      Boolean(ctx.job.params.force),
    );
    return { papers: count };
  });
});

export const PIPELINE_READY = true;
