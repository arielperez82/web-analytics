# Handoff: pipe-owns-range

## Objective

See `.docs/canonical/assessments/assessment-web-analytics-series-comparison-ownership-2026-12-05.md` (Recommendations).
The owner approved option B, staged, on 2026-12-06.

## Progress

- Branch `feat/pipe-owns-range`, worktree `.claude/worktrees/funnels`, de2fe8a..5a58669. Not pushed. No beads DB, by
  the owner's choice.
- Stages 0 to 2 are done:
  - The daily and hourly pipes take `compare` and return `previous_*` and the labels themselves.
  - The hourly pipes read days in `tz`, cut local buckets and pair on the civil slot.
  - `loadSeries` makes one call per pipe and only renames columns.
- In flight: Stage 3, deleting the dead TypeScript. Nothing has been edited yet.
- Tinybird Local is running, started with `tb local start --skip-new-version`.

## Key Anchors

- `apps/dashboard/src/lib/hour-window.ts`, `apps/dashboard/src/lib/series-comparison.ts`: dead now. Delete them with
  their tests.
- `apps/dashboard/src/lib/compare-window.ts`: dead are `comparedWindow`, `closedWindow`, `lengthInDays`,
  `endOfCurrentHour` and the `partsIn`/`offsetMs` imports. Keep `isDay`, `isValidInstant`, `COMPARE_*`,
  `isCompareChoice` and `CompareChoice`.
- `apps/dashboard/src/components/Kpis.tsx:165` :: `hourBucket(params) ?? 1`. Check what it feeds before touching `grain.ts`.
- `apps/tinybird/src/hour-slots.ts`: the shared hourly window, slots and labels.

## Decision Rationale

- The daily pipes refuse `from_at` and `to_at` (`DAYS_ONLY_ERROR`), and the proxy relays the refusal. The UI only
  sends `from_at` with the hour grain.
- The BFF rule: an absent column drops the metric, and a null passes through. The missing spring hour has a null
  current.
- No `previous_bar_percent`, because the UI does not read `bar_percent` (YAGNI).

## Next Steps

1. Stage 3: delete the dead code above, test first where the tests change. Also drop `ProxyDeps.now` if nothing else
   uses it.
2. Run `/review:review-changes`, the full Tinybird acceptance suite (`TB_VERSION_WARNING=0 pnpm test:acceptance:tinybird`),
   `pnpm test`, `pnpm test:acceptance:dashboard` and `lint:ui-arithmetic`.
3. Push, then open a PR. The owner rebase-merges it.

## Open Questions

- Does `hourBucket` stay in the UI? It decides whether the hour grain is available, which is request preparation. The
  pipe derives the same rule independently, so the two can drift.
