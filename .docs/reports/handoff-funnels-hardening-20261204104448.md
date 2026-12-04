# Handoff: funnels-hardening

## Objective

See `.docs/reports/handoff-funnels-report-20261202135600.md`, section Next Steps. There is no beads DB, by the user's
choice, so the tasks are listed here.

## Progress

- #166 is merged with a rebase merge. `feat/funnels-hardening` is restacked on `origin/main`. Not pushed yet.
- Hardening steps 1-6 are done (9640a11..49214a4).
- The review gate ran in diff scope, Pass 1 only, with Codex as a second model family. Seven findings; see
  `review-funnels-hardening-20261204.md`.
- R2, R3, R4, R5 and R6 are fixed, one commit each, ending at 0636717.
- Remaining: R1/R7. The proxy range guard is skipped for a malformed or one-sided `date_from`/`date_to`.

## Key Anchors

- `apps/dashboard/src/lib/endpoint-proxy.ts` :: `isFunnelRangeTooLong` — the R1/R7 site.
- `.docs/reports/review-funnels-hardening-20261204.md` — findings, grades and dispositions.

## Decision Rationale

- R1/R7 is Fix Required, not a suggestion: guards fail closed. The pipe still refuses such a range, but as a 502.
- R6: the proxy moves `date_from` to the first data before it derives the comparison. This changes the daily series too.

## Next Steps

1. R1/R7, test first:
   - In `isFunnelRangeTooLong`, a malformed day (`isDay` in compare-window.ts) gets a 400 "Invalid date_from" or
     "Invalid date_to".
   - A missing bound takes the pipe's default before measuring: `date_to` = today, `date_from` = today - 6.
   - Add proxy tests for `2010-1-1` and for each missing bound.
2. Rerun `/review:review-changes` on the full branch, then:
   - `review-evidence-writer --tier final_sweep --base-sha $(git merge-base HEAD origin/main) --head-sha HEAD`.
3. Before pushing:
   - full Tinybird acceptance in the background;
   - funnels Playwright with `playwright.worktree.local.config.ts`;
   - `pnpm test:dashboard`.
4. Push, then `gh pr create --base main`.

## Open Questions

- The overview Playwright test "hours are not offered for ninety days" failed once under load and passed 3/3 alone.
  It's a flake outside this branch.
