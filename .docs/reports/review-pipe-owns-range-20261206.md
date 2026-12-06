# Review: pipe-owns-range, round 1

- Range `819c712..e782a9e` (18 commits, 28 code files). `819c712` has the same tree as `origin/feat/funnels-hardening`.
- Scope was chosen automatically as **diff**: low risk and no sensitive paths. The blast-radius index reported a
  coverage gap (`fallbackFull: true`), so a full-scope run is still available.
- Pass 1 seats:
  - code-reviewer (Codex)
  - test-quality-reviewer (Codex)
  - security-assessor (Claude)
- The verifier graded the one verify-bucket finding.
- Checks run at `e782a9e`:
  - `pnpm test`: pass.
  - Tinybird acceptance: 53 files, 1070 passed, 8 skipped.
  - Dashboard Playwright: 76 passed.
- There is no beads DB, by the owner's choice, so this file is the findings record.

## Merge log

| Bucket              | IDs                                                   |
| ------------------- | ----------------------------------------------------- |
| keptOverlap         | TQ1+CR1, TQ2+CR3                                      |
| judged              | TQ3, TQ4, TQ5, TQ6, CR2, CR4, SA3, CR5, CR6, SA1, CR7 |
| verify → downgraded | SA2                                                   |

Orchestrator check:

- **Reproduced in ClickHouse (Tinybird Local):**
  - CR2: `toDateTime(toDate('2018-11-04'), 'America/Sao_Paulo')` is 01:00, so `addDays(start, 1)` ends at 01:00 the
    next day.
  - CR4: `subtractSeconds('1970-01-01 01:00:00', 7200)` wraps to 2106-02-07.
- **Confirmed by reading the SQL or the test:** CR3, CR5, CR6, CR7, TQ5.
- **Taken from the seats without re-running:** the rest.

## 🔴 Fix Required (all ASK: each fix changes pipe behaviour or a test's data)

| ID  | Agent                        | Finding                                                                                                                                                                                                                                                        | Location                                                   |
| --- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| F1  | test-quality + code-reviewer | **Hourly slots use elapsed hours from local midnight, not the local clock.** On Lord Howe's 30-minute clock change, a 03:05 hit lands in the slot labelled 02:30 (spring forward). A 02:15 hit lands in the repeated 01:30 slot (fall back).                   | `apps/tinybird/src/hour-slots.ts:31-44`                    |
| F2  | test-quality + code-reviewer | **A repeated hour that exists only in the previous period duplicates a current label.** Comparing Madrid 2026-10-26 with 10-25 gives the synthetic current slot the label `2026-10-26 02:00:00`, the same as the real 02:00 slot. The chart keys on the label. | `apps/tinybird/src/hour-slots.ts:97-98`                    |
| F3  | code-reviewer                | **A skipped local midnight extends the compared day.** `namedEndSql` adds days to an instant that starts at 01:00, so the compared day runs an hour into the next day (São Paulo, 2018-11-04). Compute the end from the civil date.                            | `apps/tinybird/src/window.ts:99`                           |
| F4  | code-reviewer                | **An exact comparison before 1970 wraps to 2106.** The days branch refuses a compared period before 1970; the `from_at` branch does not (SA3 notes the same gap).                                                                                              | `apps/tinybird/src/window.ts:89-96`                        |
| F5  | code-reviewer                | **`to_at` without `from_at` is silently ignored.** The hourly pipes fall back to the default seven days. The daily pipes already refuse it.                                                                                                                    | `apps/tinybird/src/window.ts:19-21`                        |
| F6  | code-reviewer                | **The 744-bucket cap counts hours ÷ size, but buckets restart at local midnight.** 149 days of 5-hour buckets passes the cap and returns 745 rows.                                                                                                             | `apps/tinybird/src/hour-slots.ts:28`                       |
| F7  | test-quality                 | **The open-window test is flaky.** In the first minute of an hour, `seen` falls in the hour before, so the seeded previous hit lands one slot off.                                                                                                             | `acceptance/tinybird/series-loader.acceptance.test.ts:275` |
| F8  | test-quality                 | **Exact-window pairing is only tested in UTC.** Nothing pins the wall-clock pairing across a clock change.                                                                                                                                                     | `acceptance/tinybird/hourly-series.acceptance.test.ts:619` |
| F9  | test-quality                 | **The multi-day slot test compares two pipes that share the slot SQL**, so a shared mistake passes. Assert explicit pairs instead.                                                                                                                             | `acceptance/tinybird/hourly-slots.acceptance.test.ts:74`   |
| F10 | test-quality                 | **Previous sessions and pageviews are both 4**, so swapping them passes.                                                                                                                                                                                       | `acceptance/tinybird/daily-series.acceptance.test.ts:283`  |

## 🟡 Suggestions

| ID  | Agent                                   | Finding                                                                                                                                                                                                                                    | Location                                           |
| --- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| S1  | code-reviewer                           | **A missing spring-forward hour gets `bar_percent` 0 instead of null on a quiet day.** The UI does not read `bar_percent`.                                                                                                                 | `apps/tinybird/src/endpoints.ts:710`               |
| S2  | security-assessor (verifier: downgrade) | **The refusal relay matches substrings**, so an unrelated 400 could show a compare refusal. It is the wrong message only; nothing leaks.                                                                                                   | `apps/dashboard/src/lib/endpoint-proxy.ts:177-192` |
| S3  | security-assessor                       | **The cap's `throwIf` fires before the scan only because `missingSlotLabelSql` reads `checked_bucket_size` in a subquery.** No scan reads that column. Attach the cap to `current_start_at` and pin `ExceptionBeforeStart`. Pairs with F6. | `apps/tinybird/src/hour-slots.ts:26-28`            |

## 🔵 Observations

| ID  | Agent             | Finding                                                                                                                                                                             |
| --- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | security-assessor | **Injection and tenant scoping are clean.** Every new template parameter is quoted or typed, `compare` is allowlisted and every new read is tenant-scoped. A bad `tz` fails closed. |
| O2  | security-assessor | **The ESLint security plugin crashed** (`@typescript-eslint/parser` missing). semgrep, secret-scan, pips-scan and trivy ran clean.                                                  |
| O3  | orchestrator      | **`pnpm test:acceptance:dashboard` finds no tests inside a worktree.** `testIgnore: ['**/.claude/**']` matches the worktree's own path.                                             |

## Per-agent result

| Agent                 | Backend | Fix Required | Suggestions | Observations | Status  |
| --------------------- | ------- | ------------ | ----------- | ------------ | ------- |
| security-assessor     | Claude  | 0            | 2           | 1            | ✅ Pass |
| test-quality-reviewer | Codex   | 6            | 0           | 0            | ❌ Fail |
| code-reviewer         | Codex   | 7            | 1           | 0            | ❌ Fail |

Overall: ❌ **Fail**, with 10 Fix Required after merging overlaps.

Panel family composition: Codex (2 seats) and Claude (1 seat), so 2 distinct families.

## Round 1 dispositions

Each finding was fixed in its own commit.

| ID  | Disposition                                                                                              | Commit    |
| --- | -------------------------------------------------------------------------------------------------------- | --------- |
| F1  | Documented as a limitation by the owner's choice: pinned on both Lord Howe changes, noted in both pipes. | `80f67f4` |
| F2  | Fixed: the hour repeated only on the compared day carries its own offset label.                          | `64cb6cc` |
| F3  | Fixed: the compared day ends at its own local end.                                                       | `28f9be8` |
| F4  | Fixed: an exact window whose compared period starts before 1970 is refused.                              | `ee45943` |
| F5  | Fixed: a lone `to_at` is refused, and the proxy relays the refusal.                                      | `6a73233` |
| F6  | Fixed: the cap counts buckets as each local day cuts them.                                               | `6f60f42` |
| F7  | Fixed: both hits are seeded in the current hour.                                                         | `3ea0c7f` |
| F8  | Fixed: the exact-window pairing is pinned across a Madrid clock change.                                  | `4ed48ef` |
| F9  | Fixed: explicit pairs, counts and edges per pipe. Mutating the bucket step turns them red.               | `4a60723` |
| F10 | Fixed: daily and hourly compared metrics now read 3, 2, 1, 4. Swapping the columns turns them red.       | `dbfaf66` |
| S1  | Fixed: the missing hour's `bar_percent` is null on a quiet day.                                          | `cd028ae` |
| S2  | Fixed: the relay needs the message itself or `[Error] <message>` at the start of the error.              | `4794f18` |
| S3  | Fixed: each hourly scan ANDs `checkedWindowSql`, so over-cap refusals end `ExceptionBeforeStart`.        | `4afa9dc` |
