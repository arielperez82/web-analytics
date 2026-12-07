# Handoff: pipe-owns-range

## Objective

See `.docs/reports/review-pipe-owns-range-20261206.md`. Rounds 1 to 3 are done and dispositioned on `feat/pipe-owns-range`
(worktree `.claude/worktrees/funnels`). Not pushed. No beads DB (owner's choice).

## Progress

- In flight: none. Round 3 is recorded at `d8235ae`.
- Untracked, not ours: `packages/mutation-gate/` and `.docs/canonical/tdd-violations.log`. Leave them.

## Key Anchors

- `.docs/reports/review-pipe-owns-range-20261206.md` :: round 1, 2 and 3 disposition tables, which cite commit SHAs
- `.craft/tmp/pw-dashboard.config.ts` :: Playwright config that works inside a worktree

## Decision Rationale

- Owner, 2026-12-07:
  - Push approved after the rebase.
  - `hourBucket` stays in the UI.
  - Ignore every date before analytics data exists (memory `no-pre-1970-edge-cases`). Do not test, document or ask
    about those.
- F27, Troll's two-hour change listing hours out of order: left as won't fix by my call, in the spirit of that rule.
  Not yet told to the owner.

## Next Steps

1. `git fetch && git rebase --onto origin/feat/funnels-hardening 819c712`.
2. Rerun all three suites on the rebased branch:
   - `TB_VERSION_WARNING=0 pnpm test:acceptance:tinybird`
   - `pnpm test`
   - `npx playwright test -c .craft/tmp/pw-dashboard.config.ts`
3. Remap the SHAs in all three disposition tables, matching commits by subject. Commit.
4. Push. Open the PR with base `feat/funnels-hardening`.
5. Tell the owner about F27.

## Open Questions

- None.
