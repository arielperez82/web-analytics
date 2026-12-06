# Handoff: pipe-owns-range

## Objective

See `.docs/reports/review-pipe-owns-range-20261206.md`. This session is remediating review round 1 on branch
`feat/pipe-owns-range` (worktree `.claude/worktrees/funnels`). Stage 3 is done (`e782a9e`). The branch has not been
pushed. There is no beads DB, by the owner's choice.

## Progress

- **Fixed, one commit each, all in the review file's numbering:** F2, F3, F4, F5, F6, F7, F8 and S3.
- **In flight:** F9, F10 and F1. Nothing is uncommitted.
- **Environment:** Tinybird Local is running (OrbStack → `tb local start --skip-new-version`).

## Key Anchors

- `.docs/reports/review-pipe-owns-range-20261206.md`: the findings table, with F/S IDs.
- `apps/tinybird/src/hour-slots.ts` :: `stepOfSql`, `hourStepsSql`. F1 lives here (elapsed hours from local midnight).
- `acceptance/tinybird/hourly-slots.acceptance.test.ts:74`: F9.
- `acceptance/tinybird/daily-series.acceptance.test.ts:283`: F10.
- `.craft/tmp/pw-dashboard.config.ts`: the Playwright config to use inside the worktree. The repo config's
  `testIgnore: **/.claude/**` matches the worktree path, so it finds no tests.

## Decision Rationale

- **F1:** the owner chose to document Lord Howe's 30-minute clock change as a limitation, not rework the slots.
- **F5:** the pipe refuses a lone `to_at`, and the proxy relays the message for any pipe (pipe is the final arbiter).
- **S3:** each hourly scan ANDs `checkedWindowSql`. Verified on Tinybird Local: over-cap refusals end
  `ExceptionBeforeStart`.

## Next Steps

1. **F9:** assert explicit row counts and pairs with distinct data over several days.
2. **F10:** reuse one session ID across two hits, so previous sessions and pageviews differ in both grains.
3. **F1:** pin the Lord Howe behaviour with an acceptance test and note the limitation in the hourly pipe descriptions.
4. **Optional suggestions:** S1 (`bar_percent` null on a missing hour) and S2 (anchor the relay match).
5. **Full checks:** `TB_VERSION_WARNING=0 pnpm test:acceptance:tinybird` in the background (about 11 min), `pnpm test`,
   and Playwright with the config above.
6. **Review round 2:** `/review:review-changes --mode full` on `819c712..HEAD`, then append it to the review file.
7. **Push and PR:**
   - Restack first with `git rebase --onto origin/feat/funnels-hardening 819c712`. The trees are identical.
   - Push, then open a PR based on funnels-hardening. It has no PR yet.

## Open Questions

- Does `hourBucket` stay in the UI (`Kpis.tsx:165`)? It drives only the "per N hours" label.
