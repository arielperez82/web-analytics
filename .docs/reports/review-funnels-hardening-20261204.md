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
