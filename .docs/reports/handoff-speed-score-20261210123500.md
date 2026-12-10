# Handoff: speed-score

## Objective

Dashboard drill-downs and the Speed score. PRs #180–#189 are merged. Owner decisions are in memory:
page-in-context-and-session-filters, real-experience-score.

## Progress

- In-flight: PR #190 (branch feat/speed-score-name, worktree .claude/worktrees/speed-score). It renames
  "Real Experience Score" to "Speed score" and gives the card an info icon that is always shown. CI is pending.
  NOT merged: needs the owner's "merge".
- Blocked: none. No Beads tracker in this repo (`bd` is missing), so pending tasks are listed below.

## Key Anchors

- `apps/tinybird/src/web-vitals-score.ts` :: `SCORE_NOTE`, control points: the score's maths and sources.
- `apps/dashboard/src/lib/speed-score.ts` :: `SPEED_SCORE_EXPLANATION`, `scoreNote`: the info-icon text.
- `packages/client/src/tinybird-analytics.ts` :: `config.webVitals` block: registers the 5 web-vitals hooks.
- `packages/client/src/index.ts` :: `finalConfig.webVitals: true`: on by default via init(); the plugin
  itself defaults to false.

## Decision Rationale

- "Speed score" over "Performance score": Performance score is Lighthouse's name for a lab score; ours is
  field data. It also matches the "Speed Insights" page.
- Web vitals capture is wired but unproven: no test shows a real browser sends all 5 to Tinybird. Client unit
  tests turn webVitals off. The demo data is seeded (e2e/seed-demo.ts).

## Next Steps

1. On the owner's "merge": wait for #190 CI to go green, merge it, pull main, rebuild Tinybird Local
   (scratchpad build-env.mts → tb-env.json), restart dev server on :3000.
2. Offered, not approved: a browser e2e test proving each of the 5 vitals reaches Tinybird.
3. Offered, not approved: align the older vitals endpoints' TTFB thresholds from 500/1000 to 800/1800.
4. Offered, not approved: remove leftover worktrees and branches from merged PRs; fix the flaky skip-link test.

## Open Questions

- Should the vitals e2e proof be built (owner asked to "confirm the 5 metrics are captured")?
