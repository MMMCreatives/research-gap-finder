<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project

Research Gap Finder Open Source Edition: Next.js 16 + PostgreSQL. It shares its workspace UI, research
engine and server modules with the hosted edition (researchgapfinder.com); hosted-only features are
removed or shown with a "Hosted edition" badge (`components/Hosted.tsx`, `lib/edition.ts`).

- Workspace (`/app/*`): a client-side app mounted by `app/app/[[...path]]/page.tsx`. Routes come from
  `workspace/pages.ts` (add a page there) and `workspace/routes.ts`. React navigation: `@/lib/nav` and
  `@/lib/nav/link`, not `next/navigation` or `next/link`.
- API: `app/api/**/route.ts`, every handler wrapped in `route()` from `lib/server/api` (it rethrows Next.js
  control flow). The server enforces the edition: discover/validate modes and quick depth only.
- Data: `lib/server/db.ts` is a document store over PostgreSQL (one JSONB table) with an in-memory backend
  for tests; both pass `tests/fixtures/db-suite.ts`. Schema changes are new files in `db/migrations/`.
- Single user: `lib/server/auth.ts` (optional APP_PASSWORD). Plans: one self-hosted plan in `lib/plans.ts`.
- Evidence rules: model output is kept only when its quote is verbatim in the source; failed or unjudged
  checks stay `provisional`; every AI step has a rule-only fallback.

Verify with `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm build`.
