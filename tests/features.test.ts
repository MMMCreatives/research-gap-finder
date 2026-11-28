import { beforeEach, describe, expect, it, vi } from "vitest";
import { endpoint } from "./fixtures/endpoint";
import { db, resetDbForTests } from "@/lib/server/db";
import { createUser, sha256, SESSION_COOKIE } from "@/lib/server/auth";
import { createProject } from "@/lib/server/projects";
import { POST as createProjectPost } from "@/app/api/projects/route";
const createProjectRoute = endpoint(createProjectPost);
import { emptyPaper } from "@/lib/research/sources/types";
import { upsertPaper, allPapers, fullTextKey, fullTextOf, saveFullText } from "@/lib/server/papers";
import {
  ensureColumns,
  saveCells,
  editCell,
  cellsFor,
} from "@/lib/server/matrix";
import { buildSnapshot, snapshotMarkdown } from "@/lib/server/reports";
import {
  parseBibliography,
  storePdf,
  uploadBytes,
  type Upload,
} from "@/lib/server/intake";
import { addEvidence, createGap, recomputeGrade, updateGap } from "@/lib/server/gaps";
import { completeSchema } from "@/lib/research/schemas";
import { createComplete, emptyUsage } from "@/lib/server/llm";

beforeEach(() => {
  resetDbForTests();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function fixture() {
  const user = await createUser({
    name: "Researcher",
    email: "research@example.test",
  });
  await db.update("users", user.id, { plan: "researcher" });
  user.plan = "researcher";
  const project = await createProject({
    owner: user,
    mode: "discover",
    topic: "AI and independent learning",
    depth: "quick",
  });
  return { user, project };
}
/** A one-page PDF with one line of text, built by hand (valid xref offsets). */
function minimalPdf(text: string): Uint8Array {
  const escaped = text.replace(/[()\\]/g, (c) => `\\${c}`);
  const content = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    [`<< /Length ${content.length} >>`, 'stream', content, 'endstream'].join('\n'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

async function paper(projectId: string, index = 0) {
  return (
    await upsertPaper(
      projectId,
      {
        ...emptyPaper(`F${index}`, "openalex"),
        title: `Research fixture ${index}`,
        doi: `10.9999/fixture.${index}`,
        abstract:
          "Future research should investigate transfer to independent work.",
      },
      {
        search_id: `search-${index}`,
        query: "fixture",
        provider: "openalex",
        purpose: "test",
      },
    )
  ).paper;
}

describe("evidence and corpus integrity", () => {
  it("clears source provenance when replacing a matrix value manually", async () => {
    const { project } = await fixture(),
      p = await paper(project.id);
    await ensureColumns(project.id);
    await saveCells(
      project.id,
      p.id,
      [
        {
          key: "findings",
          value: "Original",
          quote: "Original source quote",
          section: "Results",
          status: "done",
          origin: "ai",
        },
      ],
      "full_text",
    );
    await editCell(project.id, p.id, "findings", "User interpretation");
    const cell = (await cellsFor(project.id, [p.id])).find(
      (c) => c.column_key === "findings",
    )!;
    expect(cell).toMatchObject({
      quote: null,
      section: null,
      basis: "user",
      origin: "user",
      edited: true,
    });
    expect(cell.history[0].value).toBe("Original");
  });
  it("includes every paper in a corpus larger than one HTTP page", async () => {
    const { project } = await fixture();
    for (let i = 0; i < 501; i++) await paper(project.id, i);
    expect(await allPapers(project.id)).toHaveLength(501);
    expect((await buildSnapshot(project.id)).counts.found).toBe(501);
  });
  it("does not count a retracted study as supporting evidence", async () => {
    const { project } = await fixture(),
      p = await paper(project.id);
    const gap = await createGap(
      project.id,
      {
        title: "A candidate research gap",
        statement: "Investigate long-term independent learning.",
        origin: "author_stated",
        types: ["empirical"],
        conditions: ["insufficient"],
      },
      "engine",
    );
    await addEvidence(gap.id, {
      paper_id: p.id,
      relation: "supporting",
      quote: "Future research should investigate transfer to independent work.",
      section: null,
      basis: "full_text",
      origin: "author_stated",
      note: null,
      validation_id: null,
    });
    expect(await recomputeGrade(gap.id)).toBe("moderate");
    await db.update("papers", p.id, { is_retracted: 1 });
    expect(await recomputeGrade(gap.id)).toBe("very_limited");
  });
  it("keeps domain schema fields distinct", () => {
    expect(completeSchema("computer_science").map((c) => c.key)).toContain(
      "baselines",
    );
    expect(completeSchema("medicine").map((c) => c.key)).toContain(
      "comparator",
    );
  });
});

describe("idempotent project creation", () => {
  it("returns the same project and job before quota/concurrency checks on a retry", async () => {
    const user = await createUser({
      name: "Solo",
      email: "solo@example.test",
    });
    const hash = sha256("fixture-session");
    await db.set("sessions", hash, {
      token_hash: hash,
      user_id: user.id,
      expires_at: "2099-01-01T00:00:00Z",
      created_at: new Date().toISOString(),
    });
    const request = () =>
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: {
          cookie: `${SESSION_COOKIE}=fixture-session`,
          "content-type": "application/json",
          "idempotency-key": "same-creation",
        },
        body: JSON.stringify({
          topic: "Independent learning and AI",
          start: true,
        }),
      });
    const first = await createProjectRoute(request(), undefined),
      second = await createProjectRoute(request(), undefined);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const a = await first.json(),
      b = await second.json();
    expect(b.project.id).toBe(a.project.id);
    expect(b.job.project_id).toBe(b.project.id);
    expect(await db.count("projects")).toBe(1);
  });
});

describe("bibliography, real PDF parsing and office exports", () => {
  it("parses nested BibTeX fields and repeated RIS authors", () => {
    const bib = parseBibliography(
      "@article{a,title={Learning with {AI}},author={One, A and Two, B},year={2024},doi={10.9999/a}}",
      "bibtex",
    );
    expect(bib[0].title).toBe("Learning with AI");
    expect(bib[0].authors).toHaveLength(2);
    const ris = parseBibliography(
      "TY  - JOUR\nTI  - Real imported title\nAU  - One, A\nAU  - Two, B\nPY  - 2025\nER  -",
      "ris",
    );
    expect(ris[0].authors).toHaveLength(2);
    expect(ris[0].year).toBe(2025);
  });
  it("lists ranked research questions in opportunity reports", async () => {
    const { project } = await fixture();
    const gap = await createGap(
      project.id,
      {
        title: "A candidate research gap",
        statement: "Investigate long-term independent learning.",
        origin: "author_stated",
        types: ["empirical"],
        conditions: ["insufficient"],
      },
      "engine",
    );
    const rated = (rating: string) => ({ rating, explanation: "" });
    await updateGap(
      gap.id,
      {
        assessment: {
          generatedAt: new Date().toISOString(),
          model: null,
          evidence: { grade: "limited", explanation: "" },
          novelty: rated("moderate"),
          significance: rated("moderate"),
          feasibility: { ...rated("moderate"), assumptions: [] },
          questions: ["Hard to run question?", "Doable useful question?"],
          questionRatings: [
            { question: "Hard to run question?", impact: "high", feasibility: "low", reason: "Needs ten years of data." },
            { question: "Doable useful question?", impact: "high", feasibility: "high", reason: "Uses an open dataset." },
          ],
          titles: [], aims: [], hypotheses: [], variables: [], frameworks: [],
          designs: [], contributions: [], caveats: [],
        } as never,
      },
      "engine",
      "Opportunity assessment generated",
    );
    const markdown = snapshotMarkdown(await buildSnapshot(project.id), "opportunity");
    const section = markdown.slice(markdown.indexOf("## Ranked research questions"));
    expect(section).toContain("1. **Doable useful question?**");
    expect(section).toContain("2. **Hard to run question?**");
    expect(section).toContain("13/15");
    expect(snapshotMarkdown(await buildSnapshot(project.id), "gaps")).not.toContain(
      "Ranked research questions",
    );
  });
  it("stores an uploaded PDF privately and extracts page anchors", async () => {
    // DB_BACKEND=memory: stored objects live in an in-memory map (lib/server/storage.ts).
    const objects = (globalThis as unknown as { __researchObjects?: Map<string, Uint8Array> }).__researchObjects;
    objects?.clear();
    const { user, project } = await fixture();
    const bytes = minimalPdf("Future research should evaluate independent learning after six months.");
    const file = new File([new Uint8Array(bytes)], "private-study.pdf", {
      type: "application/pdf",
    });
    const result = await storePdf(project.id, user, file);
    const retry = await storePdf(project.id, user, file);
    expect(retry.upload.id).toBe(result.upload.id);
    const keys = [...(globalThis as unknown as { __researchObjects: Map<string, Uint8Array> }).__researchObjects.keys()];
    expect(keys.filter((k) => k.startsWith(`private/${user.id}/${project.id}/`))).toHaveLength(1);
    expect(result.paper?.fulltext_status).toBe("read");
    const stored = (await db.get<Upload>("uploads", result.upload.id))!;
    expect(new TextDecoder().decode((await uploadBytes(stored)).subarray(0, 5))).toBe("%PDF-");
    // Full text goes to Storage under the project's prefix; the paper document keeps only metadata.
    const doc = (await db.get<{ fulltext_json: string | null; fulltext_key: string; fulltext_sections: number; fulltext_chars: number }>("papers", result.paper!.id))!;
    expect(doc.fulltext_json).toBeNull();
    expect(doc.fulltext_key).toBe(fullTextKey(project.id, result.paper!.id));
    expect(keys).toContain(doc.fulltext_key);
    expect(doc.fulltext_sections).toBeGreaterThan(0);
    expect(doc.fulltext_chars).toBeGreaterThan(0);
    const sections = await fullTextOf(result.paper!.id);
    expect(sections?.map((s) => s.heading).join(" ")).toContain("Page 1");
  });

  it("round-trips full text through storage and reads legacy documents", async () => {
    const { project } = await fixture();
    const created = await paper(project.id, 7);
    const sections = [{ heading: "Results", paragraphs: ["Effects persisted at six months."] }];
    await saveFullText(created.id, "read", sections as never);
    expect(await fullTextOf(created.id)).toEqual(sections);
    expect((await db.get<{ fulltext_json: unknown }>("papers", created.id))!.fulltext_json).toBeNull();
    // Clearing full text removes the object.
    await saveFullText(created.id, "unavailable", null);
    expect(await fullTextOf(created.id)).toBeNull();
    expect([...(globalThis as unknown as { __researchObjects: Map<string, Uint8Array> }).__researchObjects.keys()]).not.toContain(fullTextKey(project.id, created.id));
    // A document written before the move still reads its inline full text.
    await db.update("papers", created.id, { fulltext_key: null, fulltext_json: JSON.stringify(sections) });
    expect(await fullTextOf(created.id)).toEqual(sections);
  });
});

describe("OpenRouter adapter", () => {
  const truncated = () =>
    new Response(
      JSON.stringify({
        model: "fixture/model",
        usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.003 },
        choices: [
          { message: { content: "Incomplete" }, finish_reason: "length" },
        ],
      }),
      { status: 200 },
    );
  it("records billable usage even when truncated output is rejected", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "fixture-key");
    const fetcher = vi.fn(async () => truncated());
    vi.stubGlobal("fetch", fetcher);
    const usage = emptyUsage();
    await expect(
      createComplete(usage)({ messages: [], maxTokens: 1000 }),
    ).rejects.toThrow("output limit");
    // One retry with a doubled budget, both billed.
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(usage).toMatchObject({
      inputTokens: 40,
      outputTokens: 20,
      costUSD: 0.006,
    });
  });
  it("adds thinking room per task and retries a truncated answer with a larger budget", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "fixture-key");
    const bodies: { max_tokens: number; reasoning: unknown }[] = [];
    const fetcher = vi.fn(async (_url: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return bodies.length === 1
        ? truncated()
        : new Response(
            JSON.stringify({
              choices: [
                { message: { content: "Complete" }, finish_reason: "stop" },
              ],
            }),
            { status: 200 },
          );
    });
    vi.stubGlobal("fetch", fetcher);
    expect(
      await createComplete()({ messages: [], maxTokens: 2400 }),
    ).toBe("Complete");
    // 2400 answer + 4000 thinking room, then doubled once.
    expect(bodies.map((b) => b.max_tokens)).toEqual([6400, 12800]);
    expect(bodies[0].reasoning).toEqual({ effort: "medium", exclude: true });
    bodies.length = 0;
    await createComplete()({ task: "review", messages: [], maxTokens: 900 });
    expect(bodies[0]).toMatchObject({
      max_tokens: 8900,
      reasoning: { effort: "high", exclude: true },
    });
  });
  it("uses the configured model, keeps the key server-side and accounts for token usage", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "fixture-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        expect(new Headers(init.headers).get("Authorization")).toBe(
          "Bearer fixture-key",
        );
        expect(JSON.parse(init.body).messages[0].content).toBe(
          "A source question",
        );
        return new Response(
          JSON.stringify({
            model: "fixture/model",
            usage: { prompt_tokens: 12, completion_tokens: 4 },
            choices: [
              {
                message: { content: "Verified fixture response" },
                finish_reason: "stop",
              },
            ],
          }),
          { status: 200 },
        );
      }),
    );
    const usage = { calls: 0, inputTokens: 0, outputTokens: 0, byModel: {} };
    expect(
      await createComplete(usage)({
        messages: [{ role: "user", content: "A source question" }],
      }),
    ).toBe("Verified fixture response");
    expect(usage.inputTokens).toBe(12);
  });
  it("reports missing credits without silently inventing results", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "fixture-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 402 })),
    );
    await expect(createComplete()({ messages: [] })).rejects.toMatchObject({
      code: "quota",
    });
  });
});

