/**
 * Challenge a gap (pipeline step 9): independent searches for work that would address or contradict
 * it, legal full text where available, a judgment with verified quotes, then narrow, close or keep.
 * A failed or unjudged search never counts as validation success.
 */
import "server-only";
import {
  dataBlock,
  GROUNDING_RULES,
  parseJson,
  propagateGeneratorAbort,
} from "@/lib/research/ai";
import {
  judgeChecks,
  type GapCandidate,
  type GapFoundPaper,
} from "@/lib/research/gapAnalysis";
import type { RunCeilings } from "@/lib/plans";
import { searchSources } from "@/lib/research/sources";
import { readOpenText } from "./fulltext";
import { db } from "./db";
import {
  PROVIDER_LABELS,
  type SourceGroup,
} from "@/lib/research/sources/types";
import type { GapStatus } from "@/lib/research/taxonomy";
import { keywords } from "@/lib/research/plan";
import { lexicalRelevance } from "@/lib/research/screen";
import type { Complete } from "./llm";
import { llmAvailable } from "./llm";
import {
  addEvidence,
  addValidation,
  getGap,
  listEvidence,
  recomputeGrade,
  updateGap,
  type Gap,
} from "./gaps";
import {
  getPaper,
  readableText,
  recordSearch,
  saveFullText,
  sectionOf,
  upsertPaper,
  type Paper,
} from "./papers";
import { getProjectRaw } from "./projects";

export type ChallengeContext = {
  complete: Complete;
  ceilings: RunCeilings;
  jobId: string | null;
  signal?: AbortSignal;
  log?: (message: string, level?: "info" | "warn") => void;
  /** Shared job budget for searches; returns false when exhausted. */
  takeSearch?: () => boolean;
  onFullText?: () => void;
  takeFullText?: () => boolean;
  reviewOnly?: boolean;
  sensitivity?: boolean;
};

const currentYear = () => new Date().getUTCFullYear();

async function challengeQueries(
  ctx: ChallengeContext,
  topic: string,
  gap: Gap,
  count: number,
): Promise<{ query: string; recent: boolean }[]> {
  const base = [...gap.checks];
  if (ctx.sensitivity) {
    base.unshift(
      `${topic} ${projectTerms(gap)}`,
      `${topic} systematic review ${gap.scope ?? ""}`,
      `${topic} replication ${gap.unresolved ?? gap.title}`,
    );
  }
  if (!base.length)
    base.push(`${topic} ${gap.unresolved ?? gap.title}`.slice(0, 280));
  if (base.length < count && llmAvailable()) {
    try {
      const raw = await ctx.complete({
        task: "fast",
        json: true,
        maxTokens: 600,
        signal: ctx.signal,
        messages: [
          {
            role: "system",
            content: `Write searches that try to DISPROVE a research gap: find studies that already answer it, use alternative terminology, or report conflicting findings. ${GROUNDING_RULES} Return {"queries":["3 to 8 keywords"]} with ${count - base.length} queries. Include the topic and the specific population, setting, method or outcome. Avoid words like gap, lack or unstudied.`,
          },
          {
            role: "user",
            content: `${dataBlock("topic", topic)}\n${dataBlock("gap", JSON.stringify({ title: gap.title, statement: gap.statement, unresolved: gap.unresolved }))}\n${dataBlock("queries_already_planned", JSON.stringify(base))}`,
          },
        ],
      });
      const extra = parseJson<{ queries?: unknown[] }>(raw)?.queries ?? [];
      for (const q of extra)
        if (typeof q === "string" && q.trim() && !base.includes(q.trim()))
          base.push(q.trim().slice(0, 280));
    } catch (error) {
      propagateGeneratorAbort(error, ctx.signal);
    }
  }
  // The last search is restricted to recent work to catch newly published answers.
  return base.slice(0, count).map((query, i, list) => ({
    query,
    recent: list.length > 1 && i === list.length - 1,
  }));
}
const projectTerms = (gap: Gap) =>
  `${gap.unresolved ?? gap.title} alternative methods`.slice(0, 200);

export async function challengeGap(
  gapId: string,
  ctx: ChallengeContext,
  round = 1,
): Promise<Gap> {
  const gap = (await getGap(gapId))!;
  const project = (await getProjectRaw(gap.project_id))!;
  const groups: SourceGroup[] = project.scope.groups?.length
    ? project.scope.groups
    : ["papers"];
  const supportIds = new Set(
    (await listEvidence(gapId))
      .filter((e) => e.relation === "supporting")
      .map((e) => e.paper_id),
  );
  const queries = await challengeQueries(
    ctx,
    project.topic,
    gap,
    ctx.ceilings.validationSearches,
  );
  const ran: {
    query: string;
    provider: string;
    found: number;
    status: string;
    error?: string | null;
  }[] = [];
  const found = new Map<string, Paper>();
  let failed = 0,
    attempted = 0;

  for (const { query, recent } of queries) {
    ctx.signal?.throwIfAborted();
    if (ctx.takeSearch && !ctx.takeSearch()) {
      ctx.log?.(`Search budget reached while challenging ${gap.code}`, "warn");
      break;
    }
    attempted += 1;
    const filters = recent ? { fromYear: currentYear() - 3 } : {};
    const result = await searchSources({ query, groups, limit: 10, filters });
    for (const runInfo of result.runs) {
      ran.push({
        query: recent ? `${query} (since ${currentYear() - 3})` : query,
        provider: PROVIDER_LABELS[runInfo.provider],
        found: runInfo.count,
        status: runInfo.status,
        error: runInfo.error ?? null,
      });
      if (runInfo.status === "failed") failed += 1;
    }
    const searchIds = new Map<string, string>();
    const newByProvider = new Map<string, number>();
    for (const info of result.runs)
      searchIds.set(
        info.provider,
        await recordSearch({
          projectId: project.id,
          jobId: ctx.jobId,
          gapId,
          purpose: ctx.sensitivity ? "sensitivity" : "challenge",
          query,
          provider: info.provider,
          filters,
          found: info.count,
          newPapers: 0,
          status: info.status,
          error: info.error,
        }),
      );
    let fresh = 0;
    for (const paper of result.papers) {
      const searchId =
        paper.providers
          .map((provider) => searchIds.get(provider))
          .find(Boolean) ?? "";
      const { paper: stored, isNew } = await upsertPaper(
        project.id,
        paper,
        {
          search_id: searchId,
          query,
          provider: paper.providers.join("+"),
          purpose: `challenge ${gap.code}`,
        },
        "challenge",
      );
      if (isNew) {
        fresh += 1;
        for (const provider of paper.providers)
          newByProvider.set(provider, (newByProvider.get(provider) ?? 0) + 1);
      }
      if (!supportIds.has(stored.id) && !stored.is_retracted)
        found.set(stored.id, stored);
    }
    for (const [provider, id] of searchIds)
      await db.update("searches", id, {
        new_papers: newByProvider.get(provider) ?? 0,
      });
    ctx.log?.(
      `${gap.code} challenge "${query.slice(0, 60)}": ${result.papers.length} results, ${fresh} new`,
    );
  }

  // Legal open-access full text for the most relevant hits (Deep and Comprehensive).
  let fulltextRead = 0;
  if (ctx.ceilings.fullText) {
    for (const paper of [...found.values()]
      .filter(
        (p) =>
          (p.pmcid || p.pdf_url || p.oa_url || p.doi) &&
          p.fulltext_status === "none",
      )
      .slice(0, 2)) {
      ctx.signal?.throwIfAborted();
      if (ctx.takeFullText && !ctx.takeFullText()) break;
      try {
        const sections = await readOpenText(paper);
        await saveFullText(paper.id, sections ? "read" : "unavailable", sections);
        if (sections) {
          fulltextRead += 1;
          ctx.onFullText?.();
        }
      } catch {
        await saveFullText(paper.id, "failed", null);
      }
    }
  }

  // Reload so newly read full text is used.
  const candidates = (
    await Promise.all([...found.keys()].slice(0, 12).map((id) => getPaper(id)))
  ).filter((p): p is Paper => Boolean(p));
  const foundForJudge: GapFoundPaper[] = await Promise.all(candidates.map(async (p) => {
    const readable = await readableText(p, 6000);
    return {
      id: p.id,
      title: p.title,
      year: p.year,
      url: p.url ?? "",
      text: readable.text,
    };
  }));

  const statusBefore = gap.status;
  let verdict: string;
  let next: GapStatus = gap.status;
  let reasoning: string;
  let stopping: string;

  const allFailed =
    attempted > 0 && ran.length > 0 && ran.every((r) => r.status === "failed");
  if (attempted === 0) {
    verdict = "not_run";
    reasoning = "No challenge search could run within the job budget.";
    stopping = "Budget exhausted before any search";
    next = gap.status === "candidate" ? "candidate" : gap.status;
  } else if (allFailed) {
    verdict = "not_run";
    reasoning = "Every challenge search failed, so the gap remains unverified.";
    stopping = "All searches failed";
    next = "provisional";
  } else if (!llmAvailable()) {
    // Without a judge, only results that share most of the gap's terms are linked, as unjudged leads.
    const terms = keywords(
      `${gap.unresolved ?? ""} ${gap.basis ?? gap.statement}`,
    )
      .filter((t) => !keywords(project.topic).includes(t))
      .slice(0, 10);
    const leads =
      terms.length >= 2
        ? candidates
            .filter((p) => lexicalRelevance(terms, p) >= 0.4)
            .slice(0, 5)
        : [];
    verdict = "not_judged";
    stopping = "No judge available";
    reasoning = `${found.size} papers were found by the challenge searches${leads.length ? `; ${leads.length} share most of this gap's terms and are linked as unjudged leads` : ""}. No AI judgment is configured: read them to decide whether they address the gap.`;
    next = "provisional";
    for (const p of leads)
      await addEvidence(gapId, {
        paper_id: p.id,
        relation: "related",
        quote: null,
        section: null,
        basis: "metadata",
        origin: "rule",
        note: "Found by a challenge search and lexically close to the gap; not judged.",
        validation_id: null,
      });
  } else {
    const candidate: GapCandidate = {
      type: "stated by authors",
      statement: gap.unresolved ?? gap.statement,
      sources: [],
      basis: gap.basis ?? gap.statement,
      checks: queries.map((q) => q.query),
    };
    // Judgments use the stronger model.
    const review: Complete = (input) =>
      ctx.complete({ ...input, task: "review" });
    const [check] = await judgeChecks(
      review,
      [candidate],
      [foundForJudge],
      ctx.signal,
    );
    if (!check) {
      verdict = "not_judged";
      reasoning =
        "The judgment could not be completed or did not pass verification; the gap stays uncertain.";
      stopping = "Judgment unavailable";
      next = "provisional";
    } else {
      verdict = check.verdict;
      const quotes = new Map((check.quotes ?? []).map((q) => [q.id, q.quote]));
      for (const f of check.found) {
        const paper = candidates.find((p) => p.id === f.id);
        const readable = paper ? await readableText(paper) : null;
        const quote = quotes.get(f.id) ?? null;
        await addEvidence(gapId, {
          paper_id: f.id,
          relation: check.verdict === "addressed" ? "addressing" : "related",
          quote,
          section: readable?.sections
            ? sectionOf(readable.sections, quote ?? "")
            : null,
          basis:
            quote && readable?.text.includes(quote)
              ? readable.basis === "full_text"
                ? "full_text"
                : "abstract"
              : "title",
          origin: "ai",
          note:
            check.verdict === "addressed"
              ? "Judged to address the gap."
              : "Judged to cover part of the gap.",
          validation_id: null,
        });
      }
      if (check.verdict === "open") {
        next = failed > 0 ? "provisional" : "supported";
        reasoning =
          failed > 0
            ? `No covering paper was identified, but ${failed} provider search${failed === 1 ? "" : "es"} failed, so the result is incomplete.`
            : `No covering paper was identified among ${found.size} results from ${attempted} independent searches. This is evidence within the searched corpus only.`;
        stopping = "No addressing evidence found";
      } else if (check.verdict === "partly_addressed") {
        next = "partially_addressed";
        reasoning = `${check.found.length} paper${check.found.length === 1 ? "" : "s"} cover part of the question.`;
        stopping = "Partial coverage found";
      } else {
        next = "addressed";
        reasoning = `${check.found.length} paper${check.found.length === 1 ? "" : "s"} with verified quotes address the question.`;
        stopping = "Addressing evidence found";
      }
    }
  }

  // A user's own status decision is not overridden by the engine; the validation is still recorded.
  const keepUser =
    gap.decided_by === "user" &&
    ["rejected", "addressed", "supported"].includes(gap.status);
  const finalStatus = ctx.reviewOnly || keepUser ? gap.status : next;
  const validationId = await addValidation({
    gap_id: gapId,
    job_id: ctx.jobId,
    round,
    kind: ctx.reviewOnly
      ? "monitoring"
      : ctx.sensitivity
        ? "sensitivity"
        : "challenge",
    queries: ran,
    results: found.size,
    failed,
    fulltext_read: fulltextRead,
    verdict,
    judged_by: verdict === "not_judged" || verdict === "not_run" ? null : "ai",
    reasoning,
    status_before: statusBefore,
    status_after: ctx.reviewOnly ? next : finalStatus,
    stopping_reason: stopping,
  });
  void validationId;
  const updated = await updateGap(
    gapId,
    {
      status: finalStatus,
      status_reason: ctx.reviewOnly ? gap.status_reason : reasoning,
      last_validated_at: new Date().toISOString(),
    },
    "engine",
    `${ctx.reviewOnly ? "Monitoring review" : "Challenge round " + round}: ${verdict.replace("_", " ")}`,
  );
  await recomputeGrade(gapId);
  return updated;
}

/** Narrow a partially addressed gap to what remains open, using the covering evidence. */
export async function narrowGap(
  gapId: string,
  complete: Complete,
  signal?: AbortSignal,
): Promise<Gap | null> {
  const gap = (await getGap(gapId))!;
  const covering = (await listEvidence(gapId)).filter(
    (e) => (e.relation === "related" || e.relation === "addressing") && e.quote,
  );
  if (!covering.length || !llmAvailable()) return null;
  try {
    const raw = await complete({
      task: "review",
      json: true,
      maxTokens: 900,
      signal,
      messages: [
        {
          role: "system",
          content: `Narrow a research gap to the part that existing work does not cover. ${GROUNDING_RULES} Return {"title":"at most 14 words","unresolved":"the narrower open question","statement":"one or two sentences","boundaries":"what the covering work already answers"}. Use only the gap and the quoted covering evidence. If nothing meaningful remains, return {"none":true}.`,
        },
        {
          role: "user",
          content: `${dataBlock("gap", JSON.stringify({ title: gap.title, statement: gap.statement, unresolved: gap.unresolved }))}\n${dataBlock("covering_evidence", JSON.stringify(covering.map((e) => ({ title: e.paper?.title, year: e.paper?.year, quote: e.quote }))))}`,
        },
      ],
    });
    const parsed = parseJson<Record<string, unknown>>(raw);
    if (!parsed || parsed.none) return null;
    const text = (v: unknown, max: number) =>
      typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
    const title = text(parsed.title, 160),
      unresolved = text(parsed.unresolved, 600);
    if (!title || !unresolved) return null;
    return updateGap(
      gapId,
      {
        title,
        unresolved,
        statement: text(parsed.statement, 1200) ?? gap.statement,
        boundaries: text(parsed.boundaries, 600) ?? gap.boundaries,
        status: "candidate",
        checks: [],
      },
      "engine",
      "Narrowed to the part not covered by the evidence found",
    );
  } catch (error) {
    propagateGeneratorAbort(error, signal);
    return null;
  }
}
