# Handoff: pipe-owns-range

## Objective

Move range and comparison logic out of the dashboard into the Tinybird pipes. The owner's rule is that the pipe is the
final arbiter: the proxy is at most a backend-for-frontend (BFF), and the UI does no calculation.

## Progress

- On branch `feat/pipe-owns-range` (from main after PR #167), commits f94b84a..0a81f57. Not pushed; no PR yet.
- Done:
  - All Time starts at the first day with data, in the pipes.
  - The pipes work out a named comparison (`compare=`) themselves, and a new `compared_window` endpoint reports both
    windows.
  - The proxy forwards `compare` and checks the format of `date_from` and `date_to` on every endpoint.
  - The expert panel on the series comparison is written up.
- In flight: nothing. The next stage is the series comparison.
- No beads DB, by the owner's choice, so this handoff carries the tasks.
- Tinybird Local may still be running. Stop it with `cd apps/tinybird && tb local stop`.

## Key Anchors

- `.docs/canonical/assessments/assessment-web-analytics-series-comparison-ownership-2026-12-05.md` :: Final synthesis,
  Recommendations. These are the plan for the series work.
- `apps/tinybird/src/window.ts` :: `comparedWindowSql`, `startAtFirstDataSql`. The shared window SQL to reuse in the
  series pipes.
- `apps/dashboard/src/lib/series-loader.ts` :: `loadSeries`. The TypeScript to remove: `comparedWindow`, `closedWindow`,
  `hourWindow`, `zonedHour`, `alignSeries`.
- `acceptance/tinybird/compare-choice.acceptance.test.ts`. The spec for the comparison, run against `compared_window`.
- `apps/dashboard/src/lib/endpoint-proxy.ts` :: `COMPARE_REFUSALS`, `refusalsFor`. Pipe refusals passed on to the
  caller.

## Decision Rationale

- Option B: the series pipes compare and pair the rows themselves. The alternative was the BFF calling
  `compared_window`; all four panellists rejected it.
- Hourly ranges given as days pair on a civil slot: local day, local hour and which occurrence of that hour. Explicit
  instants pair by elapsed offset. Counts and engagement stay two pipes per grain.
- A comparison refusal is passed on only when the request sent `compare`, so another pipe echoing the message cannot
  relabel an unrelated error.

## Next Steps

1. Get the owner's nod on the panel synthesis (option B, staged), then build Stage 0, characterisation fixtures, test
   first.
2. Stage 1, daily: `daily_series` and `daily_engagement_series` take `compare` and return `previous_*`. `loadSeries`
   makes one call per pipe.
3. Stage 2, hourly: SQL owns the instants, local bucket edges, labels and civil-slot pairing. The tests use the corrected
   Madrid DST cases in the assessment.
4. Stage 3: delete the TypeScript date maths. Then run `/review:review-changes`, full Tinybird acceptance,
   `pnpm test:dashboard` and the Playwright suite. Push and open a PR, which the owner rebase-merges.

## Open Questions

- Should `compared_window` be added to the proxy's `ALLOWED_ENDPOINTS` so the UI can label the compared period? Not
  decided.
- Codex and Cursor GPT hit their usage limits during the panel; Codex is back after 04:48. The `gemini` CLI is an
  unrelated broken package.
