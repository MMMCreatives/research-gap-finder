<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project

Research Gap Finder Open Source Edition: Next.js 16 (App Router, Cache Components) + PostgreSQL.

- Pages are thin: server pages await `params` inside `<Suspense>` and render client components from `components/`, which call the API.
- API: `app/api/**/route.ts`, every handler wrapped in `route()` from `lib/http.ts` (it rethrows Next.js control flow).
- All SQL lives in `lib/store.ts`; schema changes are new files in `db/migrations/`.
- `lib/research/` is the framework-free engine shared with the hosted edition. Keep it free of Next.js and database imports.
- Evidence rules: model output is kept only when its quote is verbatim in the source; failed or unjudged checks stay `provisional`; every AI step has a rule-based fallback.

Verify with `pnpm typecheck`, `pnpm test`, `pnpm lint` and `pnpm build`.
