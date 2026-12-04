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

1. A funnel range over 366 days (All Time on an old tenant, or a long custom range) gets the proxy's generic upstream
   error. Decide: check the range in the proxy and return the message, or clamp All Time for funnels.
2. Event-condition values are length-checked in bytes in SQL (`eventConditionsStructureSql`) and in UTF-16 units in
   `event-match.ts`. This existed before the branch, and goals share it. Fixing it with `lengthUTF8` touches goals,
   so it needs the user's approval.
3. Push and open a PR after the full suites are green.
4. Suggestions from the final sweep, for the user to pick:
   - Cost: with compare off, scan only the current range. The previous range is still read and funnelled today.
   - Correctness:
     - Key the result on the comparison as well, so a pending or failed refresh never shows the old delta under the
       new compare label.
     - Clip step labels to their column on a phone with 8 steps.
     - Read `steps` only for the funnel in the proxy.
     - Key event-condition steps by their fields rather than raw JSON, so key order cannot bypass the duplicate guard
       on a direct pipe call.
     - Cover exact `from_at`/`to_at` windows up to 366 days 23 hours. Either widen `windowFunnel` to 367 days or check
       elapsed seconds.
   - Tests:
     - an 8-step funnel
     - an asymmetric `not` fixture
     - an unknown first touch
     - the exact period boundaries
     - fixtures that cannot be derived, so UI arithmetic would show
     - SQL for an empty current period
     - a fixed clock anchor
     - compare off in the browser
5. Later: a builder UI that writes `steps`, saved funnels, visitor funnels with an N-day window, then the "paths to
   conversion" report.

## Decision Rationale

- Filters judge a session on its first known location (`argMin(location, (location = '', timestamp))`), within each
  period. The ES→US test and the first-touch test pin this.
- Limits per adjacent step: overlapping steps can double-count, same-second ties are unordered, and events without a
  session id never count.
- No beads DB in this repo (user's choice), so tasks are listed here.
