# Contributing

Thanks for helping. This project finds research gaps that people put in theses and grant proposals, so **correctness beats features**.

## Ground rules

- **Never weaken the evidence rules.** Model output must be checked against source text (verbatim quotes), missing values stay "not reported", and a failed or unjudged check must never read as an open gap. PRs that relax these will be declined.
- **Keep model calls small and focused**: one paper or one small batch per call, with its own output contract. Do not merge steps into one large prompt.
- **Every AI step needs a rule-based fallback** so the app works without a model.
- **Tests for behaviour changes.** `tests/pipeline.test.ts` runs the whole discovery job with sources faked; `tests/fixtures/db-suite.ts` runs on both data backends, including real Postgres (PGlite). Extend them.

## Setup

```bash
pnpm install
pnpm test && pnpm typecheck && pnpm lint && pnpm build
```

You need PostgreSQL only to run the app (`pnpm dev`), not to run the tests.

## Good first contributions

- A new scholarly source adapter in `lib/research/sources/providers.ts` (follow the `FoundPaper` shape and add a parser test).
- Better rule-based extraction patterns in `lib/research/extraction.ts`, with test sentences.
- UI translations and accessibility fixes in `components/` and `workspace/`.
- Docs: deployment guides for specific hosts.

## Database changes

Application data lives in the `documents` table (see `lib/server/db.ts`), so most features need no migration. For new tables or indexes, add a numbered file in `db/migrations/` (never edit an applied one) that runs on PostgreSQL 14+ and on PGlite.

## Pull requests

Keep PRs focused, describe the user-visible change, and include before/after output for engine changes. By contributing you agree your work is licensed under the MIT License.
