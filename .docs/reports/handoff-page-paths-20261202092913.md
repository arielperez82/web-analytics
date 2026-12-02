# Handoff: page-paths

## Objective

Web-analytics roadmap, in order: 1 UTM/campaigns (done), 2 entry/exit rates (done), 3 next/previous pages (built),
4 funnels (confirm design with user first).

## Progress

- Branch chain, all UNPUSHED, never merge/push without user go-ahead: feat/utm-ingest -> feat/entry-exit-pages ->
  feat/page-paths (HEAD 8087344).
- Step 3 built + committed: next_pages/previous_pages pipes, proxy allowlist (pathname cap 1000), `page` in URL
  state, PagePathsTable, /reports/paths, Pages-report names link to it.
- NOT done for step 3: review gate (3 parallel Pass 1 agents on 32a224d^..8087344), full Tinybird suite re-run,
  browser check.
- Steps 1-2 reviewed, fixes applied; full suite was green at 5ef6c8e (856 pass).

## Key Anchors

- `apps/tinybird/src/endpoints.ts` :: edgePages / stepSessionsSql / nextPages — shared edge machinery
- `apps/dashboard/src/components/EdgePagesTable.tsx` :: EDGES — 4 edges, share change neutral
- `apps/dashboard/src/components/PagePathsTable.tsx` — needs state.page
- `acceptance/tinybird/page-paths.acceptance.test.ts` — 10 tests
- `apps/dashboard/src/lib/dashboard-state.ts` :: parsePage

## Decision Rationale

- Share = steps / sessions that viewed page; change badge neutral (no good/bad).
- Entry point: Pages report names link to /reports/paths (user chose).
- New/gone for exit and path pipes keyed on views/sessions, not rates.

## Next Steps

1. Run review gate on step 3; fix findings test-first.
2. Local Tinybird: new branch = new workspace. Deploy, get token (scratchpad token.mts or one `pnpm seed:demo`),
   set apps/dashboard/.env.local TINYBIRD_TOKEN, restart dev, check /reports/pages -> click a page.
3. Full acceptance suite: npx vitest run --config vitest.acceptance.config.ts
4. Ask user: PR/merge plan for the three branches; then step 4 funnels.

## Open Questions

- Bots now excluded by default in entry/exit pipes (PR note).
- Minor review leftovers: Show more limit not reset; no table caption.
