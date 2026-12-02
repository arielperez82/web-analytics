# Handoff: funnels-report

## Objective

Roadmap step 4, funnels. Decisions are in memory `funnels-and-conversion-paths`. Branch `feat/funnels`, worktree
`.claude/worktrees/funnels`.

## Progress

- Done (6 commits c95e79c..8c57783): `funnel` pipe plus acceptance tests; steps parsed from the URL (`funnel-steps.ts`);
  proxy allowlist. Full Tinybird suite green at c95e79c. Later commits: only `funnel` and `dashboard-proxy` acceptance
  tests re-run, plus dashboard unit tests.
- Not started: slice 3, the funnel report UI. No Overview card (user decision).
- Waiting on the user: entry point and compare visual (Open Questions).

## Key Anchors

- `apps/tinybird/src/endpoints.ts` :: `funnel`, `SESSION_FUNNEL_UNIT`: the pipe; the unit and window are the seam for
  visitor windows later.
- `apps/dashboard/src/lib/funnel-steps.ts` :: `parseFunnelSteps`, `describeFunnelStep`: the only parser for URL, builder
  and saved funnels.
- `apps/dashboard/src/app/(dash)/reports/[report]/page.tsx`: how a report view reads URL params (copy for `steps`).
- `apps/dashboard/src/components/LineChart.tsx`: accessibility pattern to copy (focusable columns, arrow and Home/End
  keys, Escape).

## Decision Rationale

- Filters are judged on the session's first touch (argMin) and pinned by the ES→US test. A last-step filter would empty
  every step before it.
- No ghost bars. Compare is a `ChangeBadge` per step: `sessions_change` on step 1, `percent_of_start_change` on later
  steps. Pending user OK.
- Limits per adjacent step: overlapping steps can double-count, same-second ties are unordered, events without a session
  id never count.

## Next Steps

1. Slice 3: Playwright spec first in `acceptance/dashboard`. Re-read memory `dashboard-target-design`.
2. Funnel report: route, `steps` from the URL that survives date, filter and compare changes (unit test
   `dashboard-state.ts`), states for invalid steps and no starts, full-width left-to-right bars from `bar_percent`,
   geometry in `lib/`, labels via `describeFunnelStep` plus `middle-truncate`.
3. `/review:review-changes` on slices 1-2. Full Playwright, dashboard unit and typecheck before push.

## Open Questions

- Entry point: no builder and no card yet. Proposed: a sidebar "Funnels" entry whose empty state links to one example
  funnel.
- Compare visual: badges (proposed) or ghost bars from `previous_percent_of_start`.
- Proxy returns 502 for `funnel` without `steps`; not yet compared with `next_pages` without `pathname`.
- No beads DB in this repo (user's choice), so tasks are listed here.
