# Review: funnels-hardening

Command: `/review:review-changes`, automatic scope. Range `4e26f4f..49214a4` on `feat/funnels-hardening`. The panel
selector resolved diff scope (risk low, no sensitive paths), so Pass 1 only.

- security-assessor: Claude.
- test-quality-reviewer: Codex.
- code-reviewer: Codex.
- Every finding was a one-off, so all went to the verify bucket (`verifyOneOffs`).
- Each finding was graded by Codex (`review-finding-verifier`) and by a separate Claude verifier per finding.

## Findings and disposition

| ID  | Seat         | Location                                             | Finding                                                                         | Codex     | Claude    | Disposition                                       |
| --- | ------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------- | --------- | --------- | ------------------------------------------------- |
| R1  | security     | `apps/dashboard/src/lib/endpoint-proxy.ts:204`       | Range guard skipped for malformed or one-sided day ranges                       | confirmed | downgrade | Fix Required (fail-closed rule for guards)        |
| R2  | test-quality | `acceptance/tinybird/funnel.acceptance.test.ts:1028` | Duplicate-key test varies only `not`                                            | confirmed | downgrade | Fix Required (mutation-blind test)                |
| R3  | test-quality | `acceptance/tinybird/funnel.acceptance.test.ts:903`  | No test that the spare day keeps a conversion across a clock change             | confirmed | confirmed | Fix Required                                      |
| R4  | code         | `apps/dashboard/src/lib/funnel-steps.ts:45`          | Dashboard duplicate key keeps order; the pipe sorts, so the proxy returns a 502 | confirmed | downgrade | Fix Required (the one parser must match the pipe) |
| R5  | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:197`       | All Time starts at the tenant's oldest domain, not the filtered one             | confirmed | confirmed | Fix Required                                      |
| R6  | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:279`       | Comparison derived before All Time moves `date_from`, so the spans differ (502) | confirmed | confirmed | Fix Required                                      |
| R7  | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:208`       | One-sided day ranges skip the proxy length check                                | downgrade | downgrade | Merged into R1                                    |

## Deterministic checks

- semgrep and secret-scan ran with no findings.
- eslint reported warnings only.
- eslint-plugin-security and mutation-gate did not run, because their output was not valid JSON.

## Round 2 — full branch

Command: `/review:review-changes`, automatic scope. Range `4e26f4f..c621208`, the full branch after R1/R7. The panel
selector resolved diff scope (risk low, no sensitive paths), so Pass 1 only.

- security-assessor: Claude.
- test-quality-reviewer: Codex.
- code-reviewer: Codex.
- `bucket-review-findings` kept nothing on overlap. All ten findings went to `review-finding-verifier` (Claude).
- `review-round-diff` is turned off by its guard setting in this environment, so the churn check was done by hand.
  This is the second round on the proxy range guard. Three findings are regressions from the R1/R7 commit. If a third
  round finds more in `funnelRangeProblem` or `startingAtFirstData`, stop patching and escalate to a design review.

| ID   | Seat         | Location                                            | Finding                                                                           | Grade       | Disposition                      |
| ---- | ------------ | --------------------------------------------------- | --------------------------------------------------------------------------------- | ----------- | -------------------------------- |
| SEC1 | security     | `apps/dashboard/src/lib/endpoint-proxy.ts:202`      | A malformed `date_from` before 2010 is moved to the first data day, not refused   | confirmed   | Fixed in ef63ebd                 |
| TQ1  | test-quality | `apps/dashboard/src/lib/endpoint-proxy.ts:287`      | Same as SEC1                                                                      | downgrade   | Fixed with SEC1                  |
| F2   | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:204`      | Same as SEC1                                                                      | downgrade   | Fixed with SEC1                  |
| F1   | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:219`      | A missing `date_from` is measured as `date_to - 6`; the pipe uses `today() - 6`   | confirmed   | Fixed in 8ccdab3                 |
| TQ2  | test-quality | `apps/dashboard/src/lib/endpoint-proxy.test.ts:538` | A missing `date_to` is measured in the viewer's zone; the pipe uses UTC `today()` | confirmed   | Fixed in 8ccdab3                 |
| F4   | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:216`      | An open exact window is measured to the end of the hour, but `to_at` is not sent  | confirmed   | Fixed in e8d9c57                 |
| F5   | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:221`      | A reversed range passes when compare is off; the pipe returns zero counts         | downgrade   | Suggestion, not fixed            |
| F3   | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:204`      | A short All Time range is forwarded when the first-data lookup fails              | rejected-fp | Intended contract                |
| TQ3  | test-quality | `acceptance/tinybird/funnel.acceptance.test.ts:939` | The exact-window tests miss overruns shorter than an hour                         | rejected-fp | —                                |
| TQ4  | test-quality | `apps/tinybird/src/endpoints.ts:2411`               | No test catches a scan of the previous period when compare is off                 | rejected-fp | The pipe already limits the scan |

The round 2 brief said "All Time refused (400) when the first-data lookup fails". That overstated the contract. All Time
is refused when the range is too long. A failed lookup leaves the range too long only when it started before any data.
A short range does not depend on the lookup, so F3 is not a defect.

The full Tinybird acceptance suite passed against local Tinybird before these fixes: 914 passed, 8 skipped. The fixes
change only the dashboard proxy.

## Round 3: the fix commits — circuit breaker tripped

Range `c621208..e8d9c57`, Pass 1 only.

- Security: Claude, with no findings.
- Code and test quality: one Codex seat.

| ID  | Seat         | Location                                            | Finding                                                                                                                                                                          | Disposition |
| --- | ------------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| F1  | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:220`      | The proxy measures a missing `date_to` as UTC today, but the pipe evaluates `today()` later. A 366-day range accepted at 23:59 UTC is 367 days after midnight and returns a 502. | Escalated   |
| TQ1 | test-quality | `apps/dashboard/src/lib/endpoint-proxy.test.ts:569` | No test sends an explicit `to_at` that differs from the generated hour end.                                                                                                      | Suggestion  |

This is the third round in a row with new findings in the proxy range guard. Each fix has exposed another place where
the proxy and the pipe measure a range differently: defaults, time zone, the hour boundary and now midnight. Patching
stops here, and the design question goes to the owner.

Proposed design: the proxy becomes the single source of the window it measured. For a funnel, it forwards every bound
it filled in (`date_from`, `date_to`, or `to_at`), so the pipe never applies a default of its own. F4 already does this
for `to_at`.

Tests after round 3's fixes:

- funnels Playwright: 8 passed.
- `pnpm test:dashboard`: 1232 passed.

## Owner decision: the pipe is the final arbiter

The owner chose a different design from the one proposed above: "the pipe should be the final arbiter. The proxy is
just an aid and should hold minimal business logic. This makes the pipe much more portable."

- 824e628 removes the proxy's funnel range guard: the length check, the default bounds and the `to_at` forwarding.
  F1 and TQ1 from round 3 go away with it.
- A Tinybird 400 whose `error` contains one of the pipe's own throwIf messages is passed on as a 400 with only that
  message. Every other non-OK reply stays a 502 "Upstream error".
- f130365 pins the relay against real Tinybird Local.
- Moving All Time (the first-data lookup) and the comparison window into the pipes is follow-up work, by the owner's
  choice.

## Round 4: the redesign

Range `836a59c..a18b0f1`, Pass 1 only.

- Security: Claude.
- Code and test quality: one Codex seat.

| ID        | Seat         | Location                                                 | Finding                                                                                                                            | Disposition                                    |
| --------- | ------------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| R1        | code         | `apps/dashboard/src/lib/endpoint-proxy.ts:293`           | A funnel refusal message from another pipe (e.g. echoed in a `top_pages` search) is passed on                                      | Fixed in d1d306c: refusals are scoped per pipe |
| R2        | test-quality | `apps/dashboard/src/lib/endpoint-proxy.test.ts:537`      | No test of a non-JSON body or a non-string `error` holding a known message                                                         | Tests added in d1d306c                         |
| R3        | test-quality | `acceptance/tinybird/dashboard-proxy.acceptance.test.ts` | The acceptance tests did not prove that the pipe, not the proxy, refused                                                           | Fixed in 28f96b8                               |
| R4        | code         | `apps/dashboard/src/lib/compare-window.ts:69`            | `windowSeconds` became dead code                                                                                                   | Removed in 7ed633e                             |
| SEC-R4-01 | security     | `apps/dashboard/src/lib/endpoint-proxy.ts:229`           | Within one pipe, a user's own input echoed in a Tinybird error can relabel that user's own 400. No upstream text is ever passed on | Accepted (observation)                         |

The `review-round-diff` circuit breaker could not be cleared through tooling, because that guard setting is off here.
The escalation was resolved by the owner's design decision.

Tests on the redesign:

- `pnpm test:dashboard`: 1226 passed.
- funnels Playwright: 8 passed.
- dashboard-proxy and funnel acceptance against Tinybird Local: passed.
- Test lint and format: clean.

## Malformed days: R1 restored as input validation

Removing the proxy guard also removed R1's format check. Against real Tinybird, a malformed funnel day reached the pipe's
`toDate`:

- `2026-02-30` came back as a 200 over a shifted range.
- An empty `date_from` came back as a 502.
- `1999-02-31` came back as the range refusal.

7842ebd restores a format check (`isDay`) on a funnel's `date_from` and `date_to`. It returns a 400 naming the field,
before the first-data lookup. This is input validation, like the proxy's checks on `from_at`, `to_at` and `tz`. The pipe
still decides the range. The acceptance tests in `dashboard-proxy.acceptance.test.ts` pin this against Tinybird Local.

## Round 5: after round 4

Range `a18b0f1..7842ebd`, one Codex seat (code and test quality). Nothing was fix-required.

| ID       | Location                                                 | Finding                                                   | Disposition     |
| -------- | -------------------------------------------------------- | --------------------------------------------------------- | --------------- |
| TQ-R5-01 | `acceptance/tinybird/dashboard-proxy.acceptance.test.ts` | No test checks that an open exact window is left open     | Test in dff75d5 |
| TQ-R5-02 | `apps/dashboard/src/lib/endpoint-proxy.test.ts:542`      | No test checks that a refusal is passed on only for a 400 | Test in dff75d5 |

## Follow-up

- Move All Time (the first-data lookup) and the comparison window from the proxy into the pipes, so the pipe owns the
  range end to end. This was deferred by the owner's choice on 2026-12-04.
