# Handoff: pipe-owns-range

## Objective

See `.docs/reports/review-pipe-owns-range-20261206.md` (round 2). Remediating it on `feat/pipe-owns-range`
(worktree `.claude/worktrees/funnels`). Unpushed. No beads DB (owner's choice).

## Progress

- Done, one commit each: F11, F13, F14, F15, F16 (with the F7 race), F21, F22, S4, S5, S6, S7.
- In flight: none.
- Untracked, not ours: `packages/mutation-gate/` and `.docs/canonical/tdd-violations.log`. Ask before deleting.

## Key Anchors

- `.docs/reports/review-pipe-owns-range-20261206.md` :: round 2 tables (F/S IDs)
- `apps/tinybird/src/endpoints.ts` :: daily descriptions, "UTC day" (F24)
- `docs/visitor-counting.md` :: series contract (F25)
- `.craft/tmp/` :: red and green logs per item; `pw-dashboard.config.ts`

## Decision Rationale

- Owner rulings, 2026-12-06:
  - F16: option B (pipes take `as_of`; the loader sends one to both calls), not A.
  - F19: document it like Lord Howe.
  - S5, S6 and S7: do them. S8 and S9: not chosen.
  - Earlier: skip F17, F18 and S4's 1970 part; keep F20; leave out F23.
- F13: a missing slot's label is the range's day plus the compared slot's local time.
- F11: the `checked_slots` node counts the distinct slots of both periods. Every hourly scan gates on it.

## Next Steps

1. Docs commits: F24 (daily descriptions say UTC), F25, F26 (assessment `:286`, machine-local links),
   F19 (Apia note in the series descriptions).
2. Record the round 2 dispositions in the review file, with commit SHAs from `git log 14d5b33..HEAD`.
3. Full checks:
   - `TB_VERSION_WARNING=0 pnpm test:acceptance:tinybird`
   - `pnpm test`
   - Playwright with `.craft/tmp/pw-dashboard.config.ts`
4. Round 3 review if warranted. Then `git rebase --onto origin/feat/funnels-hardening 819c712`.
   Confirm with the owner before pushing and opening the PR.

## Open Questions

- None open. The `as_of` param is new pipe surface; the review should look at it.
