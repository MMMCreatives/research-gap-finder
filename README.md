<div align="center">

# Research Gap Finder: Open Source Edition

**Find a research gap in the literature, with the exact quote behind it.**

Self-hosted. Free. Built on the same research engine as [researchgapfinder.com](https://researchgapfinder.com).

[Hosted version](https://researchgapfinder.com) · [How it works](https://researchgapfinder.com/how-it-works) · [What is a research gap?](https://researchgapfinder.com/guides/what-is-a-research-gap) · [License: MIT](LICENSE)

</div>

---

You type a research topic. The app searches scholarly databases, screens the abstracts, pulls the key facts from each paper into an evidence matrix, and lists the research gaps those papers point to. Every gap links to the papers and the exact passages it rests on. Then you can check any gap against fresh searches to see whether someone has already filled it.

It is for students choosing a thesis topic, researchers writing a literature review, and supervisors checking a proposal. It runs on your own computer or server, with your own PostgreSQL database, and uses the same research workspace as the hosted version.

## What you can do with it

- **Find research gaps on any topic.** Search OpenAlex, Semantic Scholar, Crossref, PubMed, Europe PMC, arXiv and OpenReview in one go. Duplicates are merged by DOI, PubMed ID, arXiv ID or title.
- **Validate your own research gap.** Write the gap you have in mind. The app searches for work that might already cover it and shows what it found.
- **Edit the search plan.** Review the drafted queries, inclusion and exclusion criteria, sources and years before you run, and run again any time.
- **Screen papers.** Abstracts are screened for relevance, each decision with its reason. You can override any decision.
- **Build an evidence matrix.** For each included paper: aim, design, population, setting, sample, outcomes, findings, limitations, future research and more. A value is kept only if its source passage appears word for word in the paper. Correct any cell; your corrections are kept, with history.
- **Get gaps that cite their evidence.** These come from author-stated limitations and future-research sentences, plus patterns across the papers, such as one country dominating, self-report measures only, no long-term follow-up, no replication or no real-world testing. Each gap has an evidence grade and a status.
- **Challenge a gap.** New searches run for each gap, and the results are judged for whether they already answer it. A gap is never called open just because the checks failed.
- **Manage your gaps.** Refine, save, reject, close, restore, merge and split gaps. Every change is kept in the gap's version history.
- **Add your own papers.** Add them by DOI, by BibTeX or RIS import, or as private PDFs (text is extracted on your server).
- **Export.** Gap reports (Markdown), gaps and evidence matrix (CSV), bibliography (BibTeX, RIS) and all your data (JSON).
- **AI is optional.** Use OpenRouter, or any OpenAI-compatible endpoint, including a local model on Ollama. With no model configured, every step runs in a rule-only mode and says so.

## How it finds research gaps

```
topic ──► plan searches ──► search 7 sources ──► screen abstracts ──► extract matrix ──► detect gaps ──► check each gap
              │                    │                     │                    │                 │               │
         rules or AI        merged + de-duplicated   include/exclude     verbatim quotes   quote- and count-  new searches,
                                                     with reasons        or "not reported" grounded, audited  judged per gap
```

The engine follows a few rules that you can check in the code:

1. **No invented evidence.** Model output is accepted only when its quote is found verbatim in the paper (`lib/research/gapAnalysis.ts`, `lib/research/extraction.ts`).
2. **A missing value is not zero.** "Not reported" is a value. A field nobody checked is never counted as absent.
3. **A count describes the sample, not the field.** "8 of 10 sampled papers are from the United States" is a reason to look, not proof of a gap. Each gap states its boundaries.
4. **Failed checks stay provisional.** If searches fail or no model can judge the results, the gap is marked *provisional*, never *open*.
5. **Small, focused model calls.** One paper or one small batch per call, each with an independent audit step. There is no single giant prompt.

To learn the method behind this, read [how to find a research gap](https://researchgapfinder.com/guides/how-to-find-a-research-gap), [how to verify a research gap](https://researchgapfinder.com/guides/how-to-verify-a-research-gap) and [types of research gaps](https://researchgapfinder.com/guides/types-of-research-gaps).

## Quick start

### With Docker (recommended)

```bash
git clone https://github.com/MMMCreatives/research-gap-finder.git
cd research-gap-finder
cp .env.example .env        # optional: add LLM_API_KEY for AI steps
docker compose up --build
```

Open http://localhost:3000. The database schema is created on first start.

### Without Docker

You need Node.js 22+, pnpm and PostgreSQL 14+ with a UTF8 database.

```bash
pnpm install
cp .env.example .env        # set DATABASE_URL
pnpm db:migrate
pnpm dev                    # http://localhost:3000
```

For production use `pnpm build && pnpm start`. Discovery runs continue in the server process after the request returns, so deploy it as a long-running Node server (Docker, a VM, Railway, Render, Fly.io). Serverless functions that freeze after the response are not supported.

## Configuration

All settings are environment variables; see [.env.example](.env.example).

| Variable | Required | What it does |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL 14+ connection string (UTF8 database) |
| `LLM_API_KEY` | no | OpenRouter key (or the key for `LLM_BASE_URL`). Turns on AI planning, screening, extraction, gap description and gap checks |
| `LLM_BASE_URL` | no | Any OpenAI-compatible endpoint, e.g. `http://localhost:11434/v1` for Ollama |
| `LLM_MODEL`, `LLM_FAST_MODEL` | no | Model ids for judgement steps and for bulk steps |
| `CONTACT_EMAIL` | no | Polite-pool contact for Crossref, OpenAlex and NCBI (faster, more reliable) |
| `OPENALEX_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `NCBI_API_KEY` | no | Higher rate limits for those sources |
| `APP_PASSWORD`, `SESSION_SECRET` | no | Protect an instance that other people can reach |
| `APP_USER_NAME` | no | The name shown in the workspace |
| `RUN_MAX_QUERIES`, `RUN_MAX_SCREENED`, `RUN_MAX_ANALYZED`, `RUN_MAX_GAPS` | no | Make each run bigger or smaller |

## Open Source Edition vs hosted

This edition covers the core workflow from topic to defensible gap. The hosted version at [researchgapfinder.com](https://researchgapfinder.com) runs the same engine with more depth and less setup.

| | Open Source | [Hosted](https://researchgapfinder.com/pricing) |
|---|:---:|:---:|
| Discover gaps, validate your own gap | ✓ | ✓ |
| Quick runs: abstracts plus the PDFs you upload | ✓ | ✓ |
| Search 7 scholarly sources, de-duplicated | ✓ | ✓ |
| Editable research scope and search plan | ✓ | ✓ |
| Abstract screening with reasons and overrides | ✓ | ✓ |
| Evidence matrix with verbatim quotes (built-in columns) | ✓ | ✓ |
| Gap detection, evidence grades, challenge searches | ✓ | ✓ |
| Refine, save, merge and split gaps, with version history | ✓ | ✓ |
| DOI, BibTeX/RIS and PDF import | ✓ | ✓ |
| Markdown, CSV, BibTeX, RIS and JSON export | ✓ | ✓ |
| Bring your own model, including local models | ✓ | managed for you |
| Deep and comprehensive runs: open-access full text, citation expansion | | ✓ |
| Novelty, contradiction, methodology, bridge, emerging, feasible-topic, paper and collection modes | | ✓ |
| Custom matrix columns and extraction templates | | ✓ |
| Narrowing, sensitivity searches, gap comparison | | ✓ |
| Development: research questions, designs and feasibility | | ✓ |
| Research landscape: coverage heatmaps, trends, citation network, topic map | | ✓ |
| Project assistant with cited answers | | ✓ |
| Monitoring for new evidence, corrections and retractions | | ✓ |
| Eight report types, PDF/DOCX/XLSX | | ✓ |
| Library across projects, Zotero and Mendeley sync | | ✓ |
| Accounts, no install, no database, no API keys | | ✓ |

Hosted-only features stay visible in the workspace with a **Hosted edition** label, so you can see what each one does.

Free tools that need no account: [novelty checker](https://researchgapfinder.com/tools/novelty-checker), [gap statement checker](https://researchgapfinder.com/tools/gap-statement-checker), [research question generator](https://researchgapfinder.com/tools/research-question-generator).

## Project structure

```
app/                 Next.js App Router: the /app/* workspace mount, /login and the API (app/api/**/route.ts)
workspace/           The research workspace, a client-side app with its own router (routes.ts, pages.ts)
components/          Workspace UI: shells, forms, evidence and job views, UI primitives
lib/research/        The research engine: sources, screening, extraction, gap analysis (framework-free)
lib/server/          Projects, papers, matrix, gaps, jobs and the discovery pipeline
lib/server/db.ts     Data layer: PostgreSQL as a document store (one JSONB table), or in memory for tests
db/migrations/       Schema, applied in order by scripts/migrate.mjs
tests/               Vitest; the data-layer suite also runs on real Postgres in WASM (PGlite)
```

Stack: Next.js 16, React 19, Tailwind CSS 4, PostgreSQL (JSONB), Zod, Vitest.

Jobs run in slices: a discovery or challenge job advances stage by stage while the browser follows it, and a timer in the server keeps unattended jobs moving. Run one long-lived server process.

```bash
pnpm test        # unit and end-to-end tests (no network, no database server needed)
pnpm typecheck
pnpm lint
pnpm build
```

## FAQ

**Is this a ChatGPT wrapper?** No. Search, de-duplication, screening rules, quote verification, gap signals and exports are ordinary code that runs without any model. The model, when you add one, does small judging and extraction steps, and its output is checked against the source text. See [Research Gap Finder vs ChatGPT](https://researchgapfinder.com/compare/research-gap-finder-vs-chatgpt).

**Does it prove my gap is new?** No tool can. It shows what these searches found and did not find, with dates and queries, so you can describe your gap honestly. See [how to write a research gap statement](https://researchgapfinder.com/guides/how-to-write-a-research-gap-statement).

**Where does my data go?** Your projects, papers and PDF text stay in your database. Searches go to the public scholarly APIs listed above. Paper text goes to a model only if you configure one, and with OpenRouter the app asks providers not to keep it (`data_collection: deny`).

**Can I use it for a systematic review?** It helps with scoping and screening, but it is not a replacement for a registered protocol. See [Research Gap Finder for systematic reviewers](https://researchgapfinder.com/for/systematic-reviewers).

## Contributing

Bug reports, source adapters, translations and tests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report security issues privately as described in [SECURITY.md](SECURITY.md).

## Citing

If this software helps your research, please cite it. GitHub's "Cite this repository" button reads [CITATION.cff](CITATION.cff).

## License

[MIT](LICENSE). You can use, change, self-host and build on it freely, including commercially. Keep the copyright and licence notice in copies.

The Research Gap Finder name and the hosted service at [researchgapfinder.com](https://researchgapfinder.com) belong to the Research Gap Finder team; the license covers the code, not the name.
