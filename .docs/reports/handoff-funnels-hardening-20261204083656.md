# Handoff: funnels-hardening

## Objective

See `.docs/reports/handoff-funnels-report-20261202135600.md` (Next Steps). Its task list is authoritative; there is no
beads DB in this repo, by the user's choice.

## Progress

- Branch `feat/funnels-hardening` is stacked on `feat/funnels` (PR #166). It is not pushed and has no PR.
- Worktree: `.claude/worktrees/funnels`.
- Done, both user decisions:
  - 29a9670: the proxy moves All Time to the first data and refuses ranges over 366 days with a clear message.
  - b7e4dce: Tinybird checks exact windows in seconds.
  - 4ef69e2: paths and steps are counted in characters.
- In flight: none. Next is suggestion 1 in the main handoff (compare off scans only the current range).
- #166 still showed OPEN on GitHub although the user said "Merged". Confirm before restacking.

## Key Anchors

- `.docs/reports/handoff-funnels-report-20261202135600.md` :: Next Steps. The ordered remaining work.
- `apps/tinybird/src/endpoints.ts` :: `funnel_sessions`, `funnelStepKeySql`, `funnelRangeGuardSql`.
- `apps/dashboard/src/lib/endpoint-proxy.ts` :: `proxyEndpoint`, `isFunnelRangeTooLong`.
- `apps/dashboard/src/components/FunnelReport.tsx` :: the `FunnelResult` key.
- `acceptance/tinybird/funnel.acceptance.test.ts` :: `funnelWithSteps`. Run it with
  `pnpm exec vitest run --config vitest.acceptance.config.ts <file>`, with tb local running.

## Decision Rationale

- **Range:** the proxy moves All Time to the first data and refuses longer ranges with a 400.
  - Rejected: clamping All Time. It would silently mislabel the range.
- **Lengths:** event values are ASCII-only (`PLAIN_VALUE`), so only paths and the steps list needed character counts.

## Next Steps

1. Work through the main handoff's Next Steps 1-6, one TDD cycle and one commit each.
2. Run `/review:review-changes` on `feat/funnels..HEAD`, then write `final_sweep` evidence.
3. Push, then run `gh pr create --base feat/funnels`.

## Open Questions

- Is #166 merged? GitHub said OPEN at 2026-12-04 08:20 UTC.
