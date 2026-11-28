<div align="center">

# Research Gap Finder: Open Source Edition

**Find a research gap in the literature, with the exact quote behind it.**

Self-hosted. Free. Built on the same research engine as [researchgapfinder.com](https://researchgapfinder.com).

[Hosted version](https://researchgapfinder.com) · [How it works](https://researchgapfinder.com/how-it-works) · [What is a research gap?](https://researchgapfinder.com/guides/what-is-a-research-gap) · [License: MIT](LICENSE)

</div>

---

You type a research topic. The app searches scholarly databases, screens the abstracts, pulls the key facts from each paper into an evidence matrix, and lists the research gaps those papers point to. Every gap links to the papers and the exact passages it rests on. Then you can check any gap against fresh searches to see whether someone has already filled it.

It is for students choosing a thesis topic, researchers writing a literature review, and supervisors checking a proposal. It runs on your own computer or server, with your own PostgreSQL database.

## What you can do with it

- **Find research gaps on any topic.** Search OpenAlex, Semantic Scholar, Crossref, PubMed, Europe PMC, arXiv and OpenReview in one go. Duplicates are merged by DOI, PubMed ID, arXiv ID or title.
- **Validate your own research gap.** Write the gap you have in mind. The app searches for work that might already cover it and shows what it found.
- **Screen papers.** Abstracts are screened for relevance automatically. You can override any decision.
- **Build an evidence matrix.** For each included paper: aim, design, population, setting, sample, outcomes, findings, limitations and future research. A value is kept only if its source passage appears word for word in the paper. You can correct any cell, and your corrections are never overwritten.
- **Get gaps that cite their evidence.** These come from author-stated limitations and future-research sentences, plus patterns across the papers, such as one country dominating, self-report measures only, no long-term follow-up, no replication or no real-world testing.
- **Check a gap against the literature.** New searches run for each gap, and the results are judged for whether they address it. A gap is never called open just because the checks failed.
- **Add your own papers.** Add them by DOI, by BibTeX or RIS import, or as private PDFs (text is extracted on your server).
- **Export.** Gap report (Markdown), evidence matrix (CSV), bibliography (BibTeX, RIS).
- **AI is optional.** Use OpenRouter, or any OpenAI-compatible endpoint, including a local model on Ollama. With no model configured, every step runs in a rule-based mode and says so.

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

You need Node.js 22+, pnpm and PostgreSQL 14+.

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
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `LLM_API_KEY` | no | OpenRouter key (or the key for `LLM_BASE_URL`). Turns on AI planning, screening, extraction, gap description and gap checks |
| `LLM_BASE_URL` | no | Any OpenAI-compatible endpoint, e.g. `http://localhost:11434/v1` for Ollama |
| `LLM_MODEL`, `LLM_FAST_MODEL` | no | Model ids for judgement steps and for bulk steps |
| `CONTACT_EMAIL` | no | Polite-pool contact for Crossref, OpenAlex and NCBI (faster, more reliable) |
| `OPENALEX_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `NCBI_API_KEY` | no | Higher rate limits for those sources |
| `APP_PASSWORD`, `SESSION_SECRET` | no | Protect an instance that other people can reach |
| `RUN_MAX_PAPERS`, `RUN_MAX_EXTRACT`, `RUN_MAX_GAPS`, … | no | Make each run bigger or smaller |

## Open Source Edition vs hosted

This edition covers the core workflow from topic to defensible gap. The hosted version at [researchgapfinder.com](https://researchgapfinder.com) runs the same engine with more depth and less setup.

| | Open Source | [Hosted](https://researchgapfinder.com/pricing) |
|---|:---:|:---:|
| Discover gaps, validate your own gap | ✓ | ✓ |
| Search 7 scholarly sources, de-duplicated | ✓ | ✓ |
| Abstract screening with reasons | ✓ | ✓ |
| Evidence matrix with verbatim quotes (fixed columns) | ✓ | ✓ |
| Gap detection, gap checks, saved gaps | ✓ | ✓ |
| DOI, BibTeX/RIS and PDF import | ✓ | ✓ |
| Markdown, CSV, BibTeX, RIS export | ✓ | ✓ |
| Bring your own model, including local models | ✓ | managed for you |
| Full-text runs with page and section anchors | | ✓ |
| Novelty, contradiction, methodology, bridge and emerging-topic modes | | ✓ |
| Custom matrix columns, discipline schemas, templates | | ✓ |
| Opposing-evidence searches, sensitivity runs, evidence grades | | ✓ |
| Literature landscape: coverage heatmaps, trends, citation network | | ✓ |
| Project assistant with cited answers | | ✓ |
| Monitoring for new evidence, corrections and retractions | | ✓ |
| Eight report types, PDF/DOCX/XLSX | | ✓ |
| Zotero and Mendeley sync | | ✓ |
| No install, no database, no API keys | | ✓ |

Free tools that need no account: [novelty checker](https://researchgapfinder.com/tools/novelty-checker), [gap statement checker](https://researchgapfinder.com/tools/gap-statement-checker), [research question generator](https://researchgapfinder.com/tools/research-question-generator).

## Project structure

```
app/                 Next.js App Router: pages and API route handlers (app/api/**/route.ts)
components/          Client components (workspace tabs, forms)
lib/research/        The research engine: sources, screening, extraction, gap analysis (framework-free)
lib/engine/          The discovery run and gap checks, wired to the database
lib/store.ts         All SQL (PostgreSQL via pg)
db/migrations/       Schema, applied in order by scripts/migrate.mjs
tests/               Vitest, against real Postgres in WASM (PGlite); network sources faked
```

Stack: Next.js 16 (App Router, Cache Components), React 19, Tailwind CSS 4, PostgreSQL, Zod, Vitest.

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
