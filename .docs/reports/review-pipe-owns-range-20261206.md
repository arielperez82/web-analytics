# Review: pipe-owns-range, round 1

- Range `c6f5305..2f11547` (18 commits, 28 code files). `c6f5305` has the same tree as `origin/feat/funnels-hardening`.
- Scope was chosen automatically as **diff**: low risk and no sensitive paths. The blast-radius index reported a
  coverage gap (`fallbackFull: true`), so a full-scope run is still available.
- Pass 1 seats:
  - code-reviewer (Codex)
  - test-quality-reviewer (Codex)
  - security-assessor (Claude)
- The verifier graded the one verify-bucket finding.
- Checks run at `2f11547`:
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
| F1  | Documented as a limitation by the owner's choice: pinned on both Lord Howe changes, noted in both pipes. | `9bad91b` |
| F2  | Fixed: the hour repeated only on the compared day carries its own offset label.                          | `e28e5d7` |
| F3  | Fixed: the compared day ends at its own local end.                                                       | `14772d5` |
| F4  | Fixed: an exact window whose compared period starts before 1970 is refused.                              | `a72a588` |
| F5  | Fixed: a lone `to_at` is refused, and the proxy relays the refusal.                                      | `c496f07` |
| F6  | Fixed: the cap counts buckets as each local day cuts them.                                               | `3dd74d5` |
| F7  | Fixed: both hits are seeded in the current hour.                                                         | `aabb26f` |
| F8  | Fixed: the exact-window pairing is pinned across a Madrid clock change.                                  | `9e67d00` |
| F9  | Fixed: explicit pairs, counts and edges per pipe. Mutating the bucket step turns them red.               | `14ed652` |
| F10 | Fixed: daily and hourly compared metrics now read 3, 2, 1, 4. Swapping the columns turns them red.       | `41721f4` |
| S1  | Fixed: the missing hour's `bar_percent` is null on a quiet day.                                          | `ec5c1be` |
| S2  | Fixed: the relay needs the message itself or `[Error] <message>` at the start of the error.              | `1fdaadd` |
| S3  | Fixed: each hourly scan ANDs `checkedWindowSql`, so over-cap refusals end `ExceptionBeforeStart`.        | `e787d68` |

## Review: pipe-owns-range, round 2

- Range `c6f5305..34b4664` (31 commits).
- Mode **full**, by explicit `--mode full`. The classifier alone would have chosen diff (risk low, no sensitive paths,
  blast-radius coverage gap).
- Briefing 5/5 answered from the handoff and this file (auto mode).
- Pass 1 seats:
  - code-reviewer (Codex)
  - test-quality-reviewer (Codex)
  - security-assessor (Claude)
- Pass 2 seats:
  - refactor-assessor (Cursor)
  - ts-enforcer (Codex)
  - cognitive-load-assessor (Codex)
  - data-boundary-reviewer (Cursor)
  - docs-reviewer (Gemini failed on a headless `mcp` permission and produced no output; fell back to Codex)
  - claims-verifier (Claude)
- Excluded: phase0-assessor (no config or scaffolding changed) and the agent, skill and command auditors (no catalog paths).
- DCHK (file delivery):
  - semgrep, secret-scan and data-boundary-check ran clean.
  - eslint ran with 13 findings. Most are existing `no-restricted-imports`; it ignores `apps/tinybird/src`.
  - ripwire-quality-delta ran with 2 verbosity warnings.
  - eslint-plugin-security, mutation-gate and cognitive-load-check did not run.
- Checks at `34b4664` (this session, logs in the session scratchpad):
  - Tinybird acceptance: 53 files, 1084 passed, 8 skipped.
  - `pnpm test`: pass. Its log holds the dashboard's 1121 passed among the per-package totals.
  - Dashboard Playwright: 76 passed.

### Round 2 merge log

| Bucket              | IDs                                                            |
| ------------------- | -------------------------------------------------------------- |
| keptOverlap         | TQ1–TQ6, CR1–CR7, CR9, TS2–TS7, TS4b, CL1–CL5, DR1, DR2, DR4   |
| judged              | CR8, CR10, CV1–CV4, RA1–RA4, TS1, TS8, CL6, DR3, DR5, DR6, DR7 |
| verify → confirmed  | RA6                                                            |
| verify → downgraded | RA5, DB1                                                       |

Orchestrator check, read-only on Tinybird Local at `34b4664`:

- **F11:** Madrid, 2026-10-26 to 11-25, `bucket_hours=1`. Each pipe returns 745 rows with `previous_period` and 744 without.
- **F13:** Lord Howe, 2026-04-06 compared with 04-05. Label `2026-04-06 01:00:00` appears twice.
- **F14:** Lord Howe, 2026-10-04 to 10-05. October 5's first slot is `00:30`, starting at 13:30Z, though local midnight
  is 13:00Z.
- **F17:** `compared_window`, Kolkata, 1970-01-02, `previous_period`. It returns `previous_from_at` `2106-02-07T00:58:16Z`.
- **F19:** Apia, 2012-01-30 to 01-31, `previous_month`. It pairs with 2011-12-31 and 2012-01-01.
- **F20:** Madrid, `from_at` 2026-11-01T01:30Z, `previous_week`. It resolves to 2026-10-25T00:30Z, the first occurrence.
  The old dashboard used 01:30Z.
- **F21:** Troll, 2026-10-25. The rows run 22:00Z, 23:00Z, 01:00Z, 00:00Z, 02:00Z.
- **Confirmed by reading:**
  - F12: `PIPE_REFUSALS` has no hourly entry.
  - F15: `engaged_sessions` ORs both look-around windows.
  - F16: the two pipe calls each close an open window with their own `now()`. The loader drops engagement on a span mismatch.
  - RA1: complexity 30 is the same at `c6f5305`.

### 🔴 Fix Required (round 2)

| ID  | Agents                 | Action | Finding                                                                                                                                                                        | Location                                                     |
| --- | ---------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| F11 | TQ, CR, TS, CL, DR     | ASK    | **The 744-bucket cap counts only current slots.** A compared repeated hour makes 745 rows. Check the paired slot count before scanning.                                        | `apps/tinybird/src/hour-slots.ts:28`                         |
| F12 | TQ, CR, TS, CL         | ASK    | **The proxy turns the hourly cap refusal into a 502.** Neither hourly pipe lists it in `PIPE_REFUSALS`. The assessment called for relaying it.                                 | `apps/dashboard/src/lib/endpoint-proxy.ts:168`               |
| F13 | TQ, CR, CL             | ASK    | **F2's fix still duplicates a label when the half-hour change is on the compared side.** The compared `01:30` slot has no offset suffix to borrow.                             | `apps/tinybird/src/hour-slots.ts:111`                        |
| F14 | TQ (S), CR, TS, CL, DR | ASK    | **F1's half-hour shift carries past the next midnight in a multi-day range.** Steps run from the period's first midnight. The description says only the transition day shifts. | `apps/tinybird/src/hour-slots.ts:44`                         |
| F15 | TQ, CR, TS, CL         | ASK    | **Comparing can change whether a session bounced.** `engaged_sessions` pools both look-around windows and matches by tenant and session alone. Tag the period.                 | `apps/tinybird/src/endpoints.ts:942`, `:773`                 |
| F16 | TQ, CR, TS, CL, DR     | ASK    | **An open window can close on two different hours.** Counts and engagement each use their own `now()`. The F7 test also re-reads the clock after the response.                 | `apps/dashboard/src/lib/series-loader.ts:93`, acceptance:275 |
| F17 | CR, TS                 | ASK    | **A day comparison near 1970 in a positive-offset zone still wraps to 2106.** The civil-date guard passes, but the local midnight is before the epoch.                         | `apps/tinybird/src/window.ts:100`                            |
| F18 | DR                     | ASK    | **`compared_window` without `compare` still uses the wrapping subtraction.** The proxy never calls this pipe.                                                                  | `apps/tinybird/src/window.ts:115`                            |
| F19 | CR, TS                 | ASK    | **A skipped civil date shifts later pairs** (Apia, 2011-12-30).                                                                                                                | `apps/tinybird/src/window.ts:138`                            |
| F20 | CR                     | ASK    | **An exact window compared by calendar now reads the first occurrence of a repeated wall time, not the second as the old dashboard did.** Needs an owner decision on the rule. | `apps/tinybird/src/window.ts:96`                             |
| F21 | CR                     | ASK    | **Uncompared hourly rows run backward on a two-hour clock change** (Troll). Order follows the local hour, then occurrence.                                                     | `apps/tinybird/src/endpoints.ts:723`                         |
| F22 | TS                     | ASK    | **Series responses are not schema-validated.** Malformed rows give the label `"undefined"` or null metrics, where a 502 belongs.                                               | `apps/dashboard/src/lib/series-loader.ts:48`                 |
| F23 | RA                     | ASK    | **The refusal strings and `COMPARE_CHOICES` are duplicated between the dashboard and the pipes.** Sharing them crosses a package boundary, so it is the owner's call.          | `endpoint-proxy.ts:166`, `compare-window.ts:3`, `window.ts`  |
| F24 | DR                     | ASK    | **The daily endpoint descriptions still say UTC days.** The SQL reads days in `tz`.                                                                                            | `apps/tinybird/src/endpoints.ts:461`, `:800`                 |
| F25 | DR                     | ASK    | **`docs/visitor-counting.md` describes the pre-branch series contract.**                                                                                                       | `docs/visitor-counting.md:126`                               |
| F26 | DR                     | ASK    | **The decided assessment gives superseded instructions** (`hourBucket`, the relay) **and machine-local links.**                                                                | assessment `:286`                                            |

### 🟡 Suggestions (round 2)

| ID  | Agents                    | Action | Finding                                                                                                                                  |
| --- | ------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| S4  | TS                        | ASK    | The S2 prefix match also accepts `[Error] …19700`. Require a Tinybird delimiter or end of string after the message.                      |
| S5  | RA                        | ASK    | `loadSeries` wraps `pairedTrends` in a `try/catch`, though nothing in it throws.                                                         |
| S6  | CL                        | ASK    | Share the final hourly pairing SQL (slot joins, synthetic labels, ordering) between counts and engagement. Over 20 lines, so ASK.        |
| S7  | RA (verifier: confirmed)  | ASK    | Parameterize the five "allows … endpoint" proxy tests (`sonarjs/parameterized-tests`).                                                   |
| S8  | RA (verifier: downgraded) | ASK    | Ripwire verbosity on the `DAY_CASES` and `HOUR_CASES` fixture tables.                                                                    |
| S9  | CV                        | ASK    | Round-1 record keeping: mutation runs for F9 and F10 not retained, 1070 at `2f11547` without a log, per-agent counts and seat IDs mixed. |

### 🔵 Observations (round 2)

| ID  | Agent                     | Finding                                                                                                                                  |
| --- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| O4  | security-assessor         | No findings. S2, S3, F4 and F5 are sound. Every new template parameter is typed or allowlisted, and every new read is tenant-scoped.     |
| O5  | refactor-assessor         | `proxyEndpoint` cognitive complexity is 30 against a limit of 15. It was already 30 at `c6f5305`, so this branch did not cause it.       |
| O6  | data-boundary (downgrade) | The daily series has no day-count ceiling. That predates this branch.                                                                    |
| O7  | claims-verifier           | PASS WITH WARNINGS. No critical claim contradicted. The F9 and F10 mutation runs did go red this session; only their logs were not kept. |

### Round 2 per-agent result

| Agent                   | Backend          | Fix Required | Suggestions | Observations | Status  |
| ----------------------- | ---------------- | ------------ | ----------- | ------------ | ------- |
| security-assessor       | Claude           | 0            | 0           | 1            | ✅ Pass |
| test-quality-reviewer   | Codex            | 5            | 1           | 0            | ❌ Fail |
| code-reviewer           | Codex            | 10           | 0           | 0            | ❌ Fail |
| refactor-assessor       | Cursor           | 3            | 3           | 0            | ❌ Fail |
| ts-enforcer             | Codex            | 7            | 1           | 0            | ❌ Fail |
| cognitive-load-assessor | Codex            | 5            | 1           | 0            | ❌ Fail |
| data-boundary-reviewer  | Cursor           | 0            | 0           | 1            | ✅ Pass |
| docs-reviewer           | Codex (fallback) | 7            | 0           | 0            | ❌ Fail |
| claims-verifier         | Claude           | 0            | 4           | 2            | ✅ Pass |

The counts are each seat's raw counts before merging. After merging, round 2 has 16 Fix Required, 6 Suggestions and 4 Observations.
Every Fix Required is ASK, so Fix-First was skipped.

Overall: ❌ **Fail**.

Panel family composition:

- Respondents: Codex (5 seats), Cursor (2 seats) and Claude (2 seats), so 3 distinct families.
- Gemini was skipped: no output, because the `mcp` permission was denied in headless mode.

### Round 2 dispositions

Owner rulings of 2026-12-06 are marked "Owner". The SHAs are from before the planned rebase onto
`feat/funnels-hardening`.

| ID  | Disposition                                                                                                        | Commit    |
| --- | ------------------------------------------------------------------------------------------------------------------ | --------- |
| F11 | Fixed: the cap counts the distinct slots of both periods, and every hourly scan waits on that check.               | `23a35e1` |
| F12 | Fixed: the proxy relays the hourly 744-bucket refusal as a 400 for both hourly pipes.                              | `4da3ecc` |
| F13 | Fixed: a missing slot's label is the range's day plus the compared slot's local time.                              | `9acad78` |
| F14 | Fixed: each day's hours restart at its own local midnight, so a half-hour change shifts only its own day.          | `70f5480` |
| F15 | Fixed: engaged sessions are tagged with their period, so comparing cannot change a bounce.                         | `105b89f` |
| F16 | Fixed (owner, option B): the pipes take `as_of` and the loader sends one to both calls. Fixes the F7 race too.     | `2caa381` |
| F17 | Not fixed (owner): no pre-1970 edge cases.                                                                         | —         |
| F18 | Not fixed (owner): `compared_window` is not exposed through the proxy, and the wrap is pre-1970.                   | —         |
| F19 | Documented (owner, like Lord Howe) and pinned on both series. Pinning showed the period is also a day short.       | `fce2741` |
| F20 | Kept (owner): an exact window compared by calendar reads the first occurrence of a repeated wall time.             | —         |
| F21 | Fixed: hourly rows run in the order they happen, even on a two-hour change.                                        | `01c8e17` |
| F22 | Fixed: a feed that is not rows of labelled records is a 502, and a non-numeric metric is left out.                 | `91b6e3d` |
| F23 | Not fixed (owner): the duplicated refusal strings and choices stay on each side of the package boundary.           | —         |
| F24 | Fixed: every endpoint that reads days in tz says so, funnel and entry and exit pages included (`14daed8`).         | `2e96be5` |
| F25 | Fixed: `docs/visitor-counting.md` describes the local-clock hourly pipes and the pipe-side pairing.                | `afde4b2` |
| F26 | Fixed: repo-relative links, and an "As built" note for `hourBucket`, the relay, `as_of` and the known limits.      | `fb85d95` |
| S4  | Fixed: the relay needs a Tinybird delimiter or end of string after the message. The 1970 part was skipped (owner). | `6aa02a0` |
| S5  | Fixed: the loader reads the engagement feed without a `try/catch`.                                                 | `b98a7de` |
| S6  | Fixed: both hourly pipes pair their slots through one builder.                                                     | `35f55d6` |
| S7  | Fixed: the allowed-endpoint proxy cases are one parameterized table.                                               | `bef7dda` |
| S8  | Not chosen (owner).                                                                                                | —         |
| S9  | Not chosen (owner).                                                                                                | —         |

## Review: pipe-owns-range, round 3

- Range `22c29ec..5c8ba9d`, the round 2 remediation.
- Scope **diff**, chosen automatically by `select-review-panel.ts` (risk low, no sensitive paths). Pass 1 only:
  - code-reviewer (Codex)
  - test-quality-reviewer (Codex)
  - security-assessor (Claude)
- Run from the `agents-and-skills` checkout, because the installed skill copy has no `zod`.
- DCHK: semgrep and secret-scan clean. eslint flagged the loader test (F31). mutation-gate did not run.
- Threat model: no declarations, so no mechanisms. The verify bucket was empty, so the verifier did not run.
- Round diff: `review-round-diff` reports that it is turned off in this environment.
- Severity: the seats gave none, so the severities in the evidence are the orchestrator's.

| ID  | Agents     | Finding                                                                                       | Location                                           | Disposition                                                                                  | Commit    |
| --- | ---------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------- |
| F27 | CR, TQ     | Comparing a two-hour spring change (Antarctica/Troll) lists compared-only hours out of order. | `apps/tinybird/src/hour-slots.ts:121`              | Won't fix: only Troll, a research station, changes its clocks by two hours.                  | —         |
| F28 | CR, TQ, SA | An `as_of` or `to_at` before `from_at` gave an empty hourly series.                           | `apps/tinybird/src/hour-slots.ts:50`               | Fixed: refused as "An exact window must end after it starts" and relayed as a 400.           | `80fc0db` |
| F29 | TQ         | The shared-now test passed when each pipe call read the clock.                                | `apps/dashboard/src/lib/series-loader.test.ts:173` | Fixed: the clock moves on between reads. The per-call mutation now fails the test.           | `55f1fd3` |
| F30 | TQ         | The bounce tests passed with the compared engagement read removed.                            | `acceptance/tinybird/*-engagement-series`          | Fixed: an engaged compared session is pinned at 0%. Removing that read now fails both tests. | `a88563f` |
| F31 | CR         | The loader test failed import-sort and unused-variable lint (follow-up: off the story goal).  | `apps/dashboard/src/lib/series-loader.test.ts:1`   | Fixed with F29.                                                                              | `55f1fd3` |

Overall: ❌ **Fail** before remediation (4 Fix Required). Every item now has a disposition.
