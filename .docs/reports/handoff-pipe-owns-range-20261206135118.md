# Handoff: pipe-owns-range

## Objective

See `.docs/reports/review-pipe-owns-range-20261206.md`, the round 2 section. This session is remediating round 2 on
`feat/pipe-owns-range` (worktree `.claude/worktrees/funnels`). The branch is unpushed. There is no beads DB, by the
owner's choice.

## Progress

- **Done:** F12 (`4282505`).
- **In flight:** none. Everything is committed.
- **Untracked, not ours:** `packages/mutation-gate/`, probably left by the DCHK mutation-gate run. Ask before deleting
  it.

## Key Anchors

- `.docs/reports/review-pipe-owns-range-20261206.md`: the round 2 Fix Required and Suggestions tables, with F/S IDs.
- `apps/tinybird/src/hour-slots.ts`: F11 (cap at line 28), F13 (line 111) and F14 (`periodStepsSql`).
- `apps/tinybird/src/endpoints.ts`: F15 (`engaged_sessions` and `periodSessionsSql`) and F24 (daily descriptions).
- `apps/dashboard/src/lib/series-loader.ts`: F16 (one `now` for both calls) and F22 (schema).
- `.craft/tmp/pw-dashboard.config.ts`: the Playwright config to use inside the worktree.

## Decision Rationale

- **Owner rulings, 2026-12-06:**
  - Skip every 1970 item (F17, F18, the 1970 part of S4).
  - F20: keep the new first-occurrence rule.
  - F22: do it.
  - F23: leave it out.
  - Do every other recommended fix.
- **F14:** restart the hourly steps at each local midnight. F1's whole-hour shift stays within the transition day.

## Next Steps

1. One commit per item, TDD, red first. Check each against Tinybird Local; the round 2 orchestrator section gives the
   repro queries.
   - F11, F13, F14, F15, F16 (with the F7 test race)
   - F22
   - F24, F25, F26 (docs)
   - S4 (needs a delimiter after the message)
2. F19 waits on the owner. It was explained in chat; the recommendation is to document it like Lord Howe.
3. Record round 2 dispositions in the review file.
4. Full checks:
   - `TB_VERSION_WARNING=0 pnpm test:acceptance:tinybird` (about 11 min)
   - `pnpm test`
   - Playwright with the config above
5. Review round 3 if the fixes warrant it. Then restack with `git rebase --onto origin/feat/funnels-hardening 819c712`,
   push, and open a PR on funnels-hardening. Confirm with the owner before pushing.

## Open Questions

- F19: document it or fix it? The owner is deciding.
- S5 to S9 were not ruled on. Should they be done?
