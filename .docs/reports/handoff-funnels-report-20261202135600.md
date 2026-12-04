# Handoff: funnels-report

## Objective

Roadmap step 4, funnels. Decisions are in memory `funnels-and-conversion-paths`. Branch `feat/funnels`, worktree
`.claude/worktrees/funnels`.

## Progress

- Slices 1-2 (c95e79c..8c57783): `funnel` pipe and its acceptance tests; steps parsed from the URL
  (`funnel-steps.ts`); proxy allowlist.
- Slice 3, the report UI (2026-12-03), is done:
  - `steps` lives in `DashboardState` as raw text and survives range, filter and compare changes.
  - `/funnels` route and a sidebar entry "Funnels". The empty state links to an example funnel.
  - `FunnelReport` draws left-to-right columns from `bar_percent` in a semantic `<ol>`, so every figure is visible
    text and no keyboard handling is needed. Invalid steps show the parser's message and fetch nothing.
  - Compare is a `ChangeBadge` per step: `sessions_change` on step 1, `percent_of_start_change` (pp) on later steps.
    Both choices were confirmed by the user on 2026-12-03.
- Review gate (`/review:review-changes`, diff-scope, Pass 1; Codex for code and tests, Claude for security). Every
  Fix Required finding is fixed, each in its own commit:
  - Each period is judged on its own events. A session crossing into the range counts in both periods, so comparing
    never changes the current figures. User decision.
  - A funnel covers at most 366 days, enforced in Tinybird. User decision.
  - The steps and range guards run as scalar `throwIf` in `funnel_sessions`, before any events are read.
  - A step path is measured with `lengthUTF8`, matching the dashboard's character count.
  - The proxy refuses a funnel without `steps` with 400 "Missing steps"; it used to return 502.
  - Changing the steps drops the old figures (`key` on the steps). An empty current period still shows the step-1
    change.
  - Tests added: exact length boundary, compare off, a new request after a range change, first touch before any step,
    split sessions, events without a session, an empty scope, and the UTC-midnight flake in the proxy test.

- Final sweep before the PR (2026-12-04). Pass 1 again, diff scope: Codex for code and tests, and Claude for security,
  code and tests. 27 findings in 20 clusters; each cluster was graded by an adversarial verifier (two lenses for the
  funnel SQL):
  - Fix Required, fixed in 9433cdd: an event now counts in every period whose window holds it. A compared week that
    overlaps the range (previous_week on a 30-day range) no longer loses the overlap from the previous period.
  - Rejected: an empty `?steps=` showing the example state is intended.
  - Downgraded to suggestions, not done (see Next Steps 4).

## Key Anchors

- `apps/tinybird/src/endpoints.ts` :: `funnel`, `SESSION_FUNNEL_UNIT`, `funnelRangeGuardSql`, `funnelStepsGuardSql`.
- `apps/dashboard/src/components/FunnelReport.tsx`; route `apps/dashboard/src/app/(dash)/funnels/page.tsx`.
- `apps/dashboard/src/lib/funnel-steps.ts`: the only parser for URL, builder and saved funnels.
- `acceptance/dashboard/funnels.acceptance.spec.ts`.
- `playwright.dashboard.config.ts` ignores `**/.claude/**`, which covers this worktree. To run it here, use a local
  config (excluded from git) that spreads the base config and sets `testIgnore: ['**/node_modules/**']`. Filter with
  `dashboard/funnels`, because the worktree path itself contains "funnels".

## Next Steps

State on 2026-12-04: PR #166 (`feat/funnels`) is open on GitHub with CI green. The user said "Merged", but GitHub
still showed it OPEN, so confirm with them. The follow-up work is on branch `feat/funnels-hardening`, stacked on
`feat/funnels`. It is not pushed, and has no PR yet.

Done on `feat/funnels-hardening`:

- 29a9670 resolves the range decision.
  - All Time sends `date_from=1970-01-01`, so every All Time funnel used to fail.
  - The proxy now moves `date_from` to the tenant's first data, as it does for the daily series.
  - It then refuses anything longer than 366 days with a 400: "A funnel covers at most 366 days; pick a shorter
    range". Whole days are counted inclusively, exact windows in seconds.
  - The report shows that message.
  - `FUNNEL_MAX_RANGE_DAYS` is pinned between the proxy and the pipe by the parity test.
- b7e4dce makes Tinybird check exact windows in seconds. `windowFunnel` keeps a day spare
  (`FUNNEL_WINDOW_SECONDS`).
- 4ef69e2 resolves the length decision.
  - Paths and the steps param are counted in characters (`lib/characters.ts`). The goal path changes with it, as the
    user approved.
  - Event values and event-match lists need no change: values are ASCII-only (`PLAIN_VALUE`).
  - Emoji boundary tests cover both the dashboard and the pipe.

Remaining, in order. The user asked for "the suggestions you think we should address". Commit after each TDD cycle:

1. Compare off: scan only the current range. Gate the WHERE in `funnel_sessions` on `isComparingSql`, and keep the
   ARRAY JOIN.
2. FunnelReport: key `FunnelResult` on `comparison?.compare` as well as the steps.
3. Clip step labels to their column on a phone. Use CSS in `globals.css` `.funnel`, and add a Playwright per-step
   containment check.
4. Proxy: read and forward `steps` only for `funnel`. Move the funnel checks into one helper, since `proxyEndpoint` is
   too complex.
5. Key adjacent duplicate steps by their fields in SQL (`funnelStepKeySql`), with a reordered-keys test.
6. Tests:
   - an 8-step funnel
   - an asymmetric `not` fixture
   - an unknown first touch
   - the exact period boundaries
   - fixtures that cannot be derived, in the UI and Playwright
   - SQL for an empty current period
   - one session with previous-only, shared and current-only events
   - compare off in the browser
   - tighten the refusal regex
7. Skipped on purpose:
   - fixed clock anchor (a larger refactor)
   - `page_hit` as a step (same as goals)
   - `hrefFor` keeping steps (existing behaviour)
8. Then run `/review:review-changes` on `feat/funnels..feat/funnels-hardening`.
9. Write `final_sweep` evidence with base `$(git merge-base HEAD main)`.
10. Push, and run `gh pr create --base feat/funnels`.
11. Once #166 merges, restack per memory `pr-and-merge-workflow`.
12. Later: a builder UI that writes `steps`, saved funnels, visitor funnels with an N-day window, then the "paths to
    conversion" report.

## Decision Rationale

- Filters judge a session on its first known location (`argMin(location, (location = '', timestamp))`), within each
  period. The ES→US test and the first-touch test pin this.
- Limits per adjacent step: overlapping steps can double-count, same-second ties are unordered, and events without a
  session id never count.
- No beads DB in this repo (user's choice), so tasks are listed here.
