# Handoff: event-matchers-151

## Objective

Issue #151: structured event-name matchers replace the regex goal operator (`gh issue view 151`).

## Progress

- Worktree `.claude/worktrees/feat-151`, branch `feat/151-event-matchers`, pushed, 3 commits, no PR.
- Done: dashboard parse/validate (`events` conditions), goals emit `goal_event_match`, proxy validates it.
- In-flight: Tinybird SQL + its acceptance tests (not started).
- bd has no database here; tasks live in this file.

## Key Anchors

- `apps/dashboard/src/lib/event-match.ts` :: wire JSON `[{op,values,not,ignore_case}]`, ops
  equals|starts_with|ends_with|contains|glob, limits 5 conditions, 10 values, 100 chars, 1000 total
- `apps/tinybird/src/endpoints.ts` :: `goalEventMatchSql`, `goalValidationSql`, `goalPatternStandaloneGuardSql`,
  `goalParams` (~L1478-1640)
- `acceptance/tinybird/conversions.acceptance.test.ts` :: pattern describe (~L409) to mirror
- `apps/dashboard/src/lib/goals.ts`, `endpoint-proxy.ts` :: done

## Decision Rationale

- One JSON string param, not arrays: Tinybird arrays are unused here and split on commas.
- Per-event semantics: a session converts if one event satisfies all conditions; any-of values within a condition.
- SQL: LIKE/ilike on escaped value (escape `\`, `%`, `_` via char(92)); glob `*`->`%`, `?`->`_`. No text interpolated;
  value is the bound literal.

## Next Steps

1. Tinybird acceptance tests first (any-of, each op, not, ignoreCase, ANDed, `_`/`%` literal, injection, tenant
   isolation, summary, refusals), then SQL: new branch in `goalEventMatchSql`; add param to `goalParams`,
   exactly-one-of check, the 2 `defined(goal_event)...` sites, length custom_error, structural throwIf guard in
   conversions and conversion_summary. Run `pnpm test:acceptance:tinybird:local` (tinybird-local container is up).
2. Dashboard: ConversionsPanel label/test, `acceptance/dashboard/conversions.acceptance.spec.ts`,
   `playwright.dashboard.config.ts` goals, README, `.env.example`.
3. Separate commit(s): remove regex (`event-pattern.ts`+test, `eventPattern` in goals, `goal_event_pattern` in proxy,
   Tinybird pattern SQL/balance guard/max length, tests, docs, config goal); restore error text "a path, an event or
   events".
4. Review gate (full scope: SQL), PR closing #151, CI, squash-merge, pull main.
5. Ask user: delete 83 remote branches of merged PRs?

## Open Questions

- Leftover worktree `agent-ab2004e0b2665abc5` (fix/tz-write-back-race) has unmerged acceptance edits; patch in
  scratchpad `tz-race-uncommitted.patch`. Keep or drop?
- Keep: `chore/handoff-parallel-issues` worktree, branch `docs/handoff-analytics-roadmap`, sibling `web-analytics-ds`.
