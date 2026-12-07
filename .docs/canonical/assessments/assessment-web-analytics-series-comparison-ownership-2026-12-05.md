---
type: assessment
endeavor: web-analytics
subject: series-comparison-ownership
date: 2026-12-05
status: decided
---

<!-- markdownlint-disable MD013 MD024 MD025 MD036 -- the panel's rounds are kept verbatim -->

# Assessment: Who owns the dashboard's time-series comparison

**Purpose:** Decide where the Overview chart's comparison lives, after the named comparison and All Time moved into the Tinybird pipes on `feat/pipe-owns-range`.

**Context:** The owner's constraints were:

- No calculation or non-rendering logic in the UI.
- The Next.js proxy may orchestrate, as a backend-for-frontend (BFF), at most.
- Ideally, all of it lives in the Tinybird endpoints. The pipe is the final arbiter.

Today `/api/series` (`apps/dashboard/src/lib/series-loader.ts`) does the following in TypeScript:

- works out the compared window
- converts local days to UTC instants for the hourly pipes
- picks `bucket_hours`
- closes an open window at the current hour
- relabels UTC hours as local hours
- pairs current with previous points by array index

The full brief is reproduced in the appendix.

## Panel

- **Format:** mixed-model, three rounds (analysis, cross-examination, convergence).
- **Date:** 2026-12-05.

| Expert                                                   | Round 1 backend            | Round 2/3 backend                                   |
| -------------------------------------------------------- | -------------------------- | --------------------------------------------------- |
| Product Analytics UX Architect                           | Claude Sonnet (subagent)   | Claude Sonnet                                       |
| Data Platform Architect (ClickHouse/Tinybird)            | Codex CLI                  | Claude Opus (Codex and Cursor GPT hit usage limits) |
| BFF and Web API Architect                                | Cursor Agent, Grok 4.7     | Grok 4.7                                            |
| QA and Correctness Engineer (time zones, DST, contracts) | Cursor Agent, Composer 2.5 | Composer 2.5                                        |

The Gemini CLI on this machine is a broken unrelated package, so no Gemini seat ran.

---

## Round 1: Independent analysis

### Product Analytics UX Architect

(Product Analytics UX Architect — Claude Sonnet) Recommendation: Option B, staged. One series pipe (or two pipes with identical schema per grain), one call per chart, pipe sole arbiter; BFF only pins tenant, validates format, relays refusals. A is a stepping stone: removes window maths but keeps pairing, relabelling and DST in TS — the parts that break visibly.
Contract (one row per x-slot): slot (ordinal), label (local ISO bucket start, already in tenant zone), previous_label, current, previous (null not zero when absent), complete=false for open bucket; response-level bucket (day/hour/2h) so UI picks tick format; also current_from_at/to_at and previous_* windows from same SQL. Wide metric columns in one row; fold engagement pipes in (the "drop trends whose length differs" is a smell).
DST: pair by slot (full outer join on ordinal within window, row_number in SQL). 23h vs 24h -> 24 slots, current null in one; 25h vs 24h -> 25 slots, previous null at tail. Repeated local hour labels carry offset to stay unique.
Partial current: pipe closes at current bucket, complete=false; previous slots beyond now remain; current null there.
SQL owns: grain (or validates the requested grain), day->instant, bucket size, local labels, slot pairing incl. DST, closing at now. BFF: tenant, format checks, refusal relay, maybe camelCase rename. Nothing else.
Risks: cost — single query tagging both windows scans each range once ~= two calls, one fewer round-trip; template weight — prefer two pipes (daily/hourly) with identical output schema; share compared-window node; parity tests mandatory.
Plan: 1 characterization tests against current BFF (month end, leap, spring/fall weeks, open day). 2 daily pipe with compare emitting paired schema; BFF passes through. 3 hourly pipe same schema with DST slots + complete flag. 4 delete alignSeries, zonedHour, hourWindow, comparedWindow, closedWindow. 5 fold engagement into same rows.

### Data Platform Architect

## Data Platform Architect

**Choose B as the destination and C as the rollout.** Ship daily comparison first, then hourly. Keep separate counts and engagement pipes so the BFF can preserve the chart when engagement fails. Each pipe returns both periods in one request. The BFF pins the tenant, validates inputs, routes by grain, relays refusals, and maps the returned fields into `/api/series`. The UI renders the supplied points. Option A leaves alignment semantics in Next.js, and `compared_window` skips the tenant/domain first-data lookup required for All Time. [Series loader](../../../apps/dashboard/src/lib/series-loader.ts) · [Window endpoint](../../../apps/tinybird/src/endpoints.ts)

**Give both pipe families one SQL contract.** Share named shifts, All Time resolution, day-to-instant conversion, open-window closure, bucket sizing, and label generation. Resolve All Time on the current side before deriving the previous range. Use one request timestamp across both feeds. Generate a shared bucket grid and return stable keys, actual start instants, local labels with UTC offsets, and nullable previous values. A quiet count bucket is zero. A missing counterpart or undefined engagement rate is null.

- **Daily** pairs by local day offset from each period’s start.
- **Hourly with explicit instants** pairs by elapsed bucket offset on equal-duration windows. Local labels can differ after a DST transition.
- **Hourly with date bounds** pairs by local day offset, wall-clock slot, and occurrence. A skipped spring slot has a null side. A repeated autumn slot has distinct UTC keys, with a null counterpart for the extra occurrence. Wider buckets use shared civil-time boundaries and report their actual duration. Equal elapsed duration alone cannot guarantee wall-clock alignment.

**Start with two bounded scans per comparing aggregation.** Keep tenant and time predicates on each branch and omit the previous branch when comparison is absent. Preserve engagement’s per-period lookback and lookahead so overlapping ranges cannot change session attribution. Benchmark a single scan with period tagging before adopting it. A pipe call reduces network fan-out, and ClickHouse can inline and rerun ordinary CTEs. Keep Tinybird templates to typed parameters, refusals, and optional branches. Check rendered queries on the deployed engine and measure bytes read, memory, and p95 latency per chart load. [ClickHouse CTEs](https://clickhouse.com/docs/reference/statements/select/with) · [Tinybird templates](https://www.tinybird.co/docs/forward/core-concepts/templating-language) · [Endpoint performance](https://www.tinybird.co/docs/forward/monitoring/analyze-endpoints-performance)

1. **Daily rollout.** Add versioned paired endpoints and preserve `/api/series` through a field-mapping adapter. Test all four compare choices, March 31 and leap-day clamping, All Time with empty and populated tenants, filter isolation, and quiet-bucket zeros versus null rates. Test a fractional-offset zone at midnight because the existing daily fast path merges UTC-hour states. [Visitor state SQL](../../../apps/tinybird/src/endpoints.ts)
2. **Hourly rollout.** With frozen time, assert Madrid’s 23/25-hour days against ordinary days, repeated-hour identities, partial final buckets, open-hour closure, and the 744-bucket limit. Verify counts and engagement share bucket keys and that an engagement failure still leaves counts renderable.
3. **Cutover.** Compare old and new results on representative traffic, verify the intended DST differences with fixtures, and gate rollout on the per-chart cost and latency baseline. Then remove TypeScript window and pairing logic. [Tinybird fixture tests](https://www.tinybird.co/docs/forward/guides/test-your-project)

### BFF and Web API Architect

**BFF and Web API Architect**

**1. Verdict.** Option B, staged. Comparing pipes already return one row with current and `previous_*` columns from shared window SQL. The series path is the leftover: `loadSeries` still shifts the window, turns local days into UTC instants, picks `bucket_hours`, closes an open hour, relabels UTC hours, and index-pairs. That last step mis-labels the tail when one local day has 23 or 25 hours. Option A only removes TypeScript that SQL already has, and leaves pairing in a place a second client would have to copy. One `series` pipe can wait until both grains share a row contract.

**2. Ownership.** The pipes own the facts. Include `comparedWindowSql` in the series pipes (an HTTP hop to `compared_window` still leaves the BFF sequencing scans). Order is: All Time clamp, close an open end at the current hour, then shift, so both sides share elapsed time. Also in SQL: day-to-instant conversion in `tz`, `bucket_hours` as a function of span, and labels via `formatDateTime` / `toTimeZone`. Daily rows pair by day index (day counts match). Hourly rows pair on civil slot — day offset, local hour, occurrence — with the current window’s real buckets as the axis. A skipped hour joins to the same hour on the other side; a repeated hour matches first occurrence to first. `bar_percent` stays a pipe figure, partitioned by period. Counts and engagement stay two scans (aggregate state versus raw hits and events); each scan covers both windows in one query with a period tag.

The BFF keeps tenant pin, auth, format checks, relay of `throwIf` refusals, and a grain switch that calls those two pipes. Mapping a wide row to `{label, current, previousLabel, previous}` is a column map. The pipe emits 0 for an empty count bucket and null for an empty rate.

**3. Risks.** One scan of both windows reads about the same bytes as two scans and cuts the series path from up to four data calls to two. The engagement lookup must pad both periods by a day. Reuse the window fragment so month-end clamping cannot drift from `compared_window`. A bare `max(value) OVER ()` would mix the two periods. `now()` is harder to freeze than `deps.now`; tests should pass explicit bounds. Null on the wire means no bucket. The chart DTO can stay stable behind the column map.

**4. Plan.**

Stage 1 — daily. `daily_series` and `daily_engagement_series` take `compare` and return `previous_date` and `previous_*`. `loadSeries` makes one call per pipe for `grain=day`. Tests: `previous_month` and `previous_year` match `compared_window` for the same params; All Time’s previous span ends the day before first data; quiet days are zero-filled; engagement nulls stay null; the BFF sends a single date range.

Stage 2 — hourly. The pipes accept `date_from` / `date_to` / `tz` / `compare` and compute instants, close, and bucket size. Tests: `America/New_York` on 2026-03-08 and 2026-11-01 (labels, same-hour join, extra occurrence has a null partner); the 744-bucket refusal is relayed; “today” closes before the shift.

Stage 3 — only with that row contract in place: one `series` pipe with `grain`, and `/api/series` becomes a pure proxy.

### QA and Correctness Engineer

## QA / Correctness Engineer (Round 1)

**1. Recommendation:** **Option B (staged: daily, then hourly)**, with **one paired-series contract** shared by count and engagement pipes. **Option A** only fixes window drift: `loadSeries` still runs a second `comparedWindow` in TypeScript while KPI pipes use SQL (`window.ts`), so the arbiter splits again. **Index pairing** (`alignSeries`) is comparison semantics, not presentation; at hour grain, equal-length _instants_ can yield 23 vs 25 local buckets—today’s BFF pairing can mislabel the tail without failing loudly. **Option C** is right sequencing, not a third design.

Reasonable variant: a thin **`series_trends`** facade over daily/hourly implementations so the UI keeps one response shape.

**2. SQL vs BFF**

| Must live in pipes (single arbiter)                                                                       | May stay in BFF (orchestration only)                                    |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `compare` → bounds (reuse `comparedWindowSql` / `compared_window`)                                        | `grain` → which endpoint; auth/tenant pin                               |
| Calendar closure for open hour windows (mirror `closedWindow`)                                            | Parallel fetch of counts + engagement (two pipes, same params)          |
| Hour: local day ↔ `from_at`/`to_at`, `bucket_hours`, bucket spine                                         | Map 400/502; reject raw `compare_*` overrides (already in `loadSeries`) |
| Zero-filled spine for **current** and **previous**                                                        |                                                                         |
| **Explicit pairing**: ordinal `i` ↔ `i` with `label`, `previous_label`, `current`, `previous` (KPI-style) |                                                                         |
| `bar_percent` scoped per window (document which)                                                          |                                                                         |
| Hour labels in **local** wall time (replace `zonedHour` in TS)                                            |                                                                         |

BFF must **not** re-shift windows, relabel hours, or pair by array index once paired rows exist. `AGENTS.md`’s allowance for alignment is a migration carve-out, not the target architecture.

**3. Risks (adversarial)**

- **Drift:** A keeps TS `comparedWindow` alongside SQL until deleted—contract tests must gate every release.
- **DST:** Hour grain needs a defined rule: e.g. spine length = `ceil(elapsed / bucket)` per window, pair by index, **null `previous_*` when lengths differ** (test in `series-comparison.test.ts` already allows trailing nulls—encode that in SQL output).
- **Cost:** Two Tinybird round-trips vs one merged pipe ≈ same scan; win is correctness and one pairing implementation, not bill reduction.
- **Templates:** Hourly compare inflates `hourly_series` nodes—watch 744-bucket cap and duplication with engagement.
- **UI contract:** Move from `{ grain, series: { sessions: [{label, current, previousLabel, previous}] } }` to pipe-native columns only if the client stays dumb; any reshaping in BFF is structural, not arithmetic.

**4. Staged plan + acceptance**

**Stage 0 (gate):** Freeze vectors from `compare-window.test.ts` / `hour-window.test.ts`; assert `compared_window` pipe parity (already the KPI source of truth).

**Stage 1 (daily):** Add `compare` to `daily_series` + `daily_engagement_series`; emit paired rows; BFF single call each; delete daily second fetch + `alignSeries` for day grain.

**Accept:** Same series JSON as golden fixtures for UTC + `America/New_York`; month-end cases (Jan 31 → Feb); All Time + compare; engagement dropped only when pipe row counts differ (explicit 4xx or documented empty).

**Stage 2 (hourly):** Move `hourlyRequest` math into pipe SQL; local labels in pipe; DST fixtures (US spring/fall single local day); assert bucket-count mismatch → trailing nulls, never wrong clock labels.

**Stage 3:** Remove TS `comparedWindow` from series path; optional TS删除 after parity CI green.

**Contract tests:** (1) pipe output schema snapshot; (2) property `len(rows) == current_day_count` or bucket count; (3) `rows[i].previous_label` matches `compared_window` previous spine label `i` when present; (4) no BFF test imports `comparedWindow` for `/api/series`.

---

## Round 2: Cross-examination

Open disagreements put to the panel:

- **D1:** the hourly pairing rule.
- **D2:** pipe topology.
- **D3:** who picks the grain and the bucket size, and whether a BFF column map is allowed.
- **D4:** one scan or two.

### Product Analytics UX Architect

**Product Analytics UX Architect — Round 2**

D1 — Civil slot, with Data Platform's explicit-instant carve-out. I concede my Round 1 ordinal full outer join (a) is wrong for DST days: ordinal pairing on a 23h vs 24h day pairs 02:00 with 03:00 and mislabels the tail; QA's (d) has the same flaw — it nulls trailing buckets but the middle is already misaligned. I side with BFF's (c) and Data Platform's (b): pairing key = day offset + local wall-clock hour + occurrence; explicit-instant requests pair by elapsed offset (equal-duration by construction). Chart at 23h spring day: 24 slots, skipped hour is a gap (current null, visible line break), previous present. At 25h fall day: 25 slots, repeated hour appears twice, previous null for the second occurrence. Data Platform's "distinct UTC keys" is right; labels carry the offset when they repeat. Nulls mean "no bucket", never zero (agrees with BFF).

D2 — Two pipes per grain, identical schema, counts and engagement separate. I withdraw folding engagement; the other three converge that a failing engagement scan must not blank the chart. Cost: BFF joins two responses; Data Platform's shared bucket key makes it mechanical. Require a contract test that both pipes emit identical slot keys. Facade (QA) or single `series` pipe (BFF Stage 3) later.

D3 — Pipe picks grain and bucket_hours; BFF may column-map. Routing on a validated grain param is fine; the BFF deriving bucket_hours from span is not — that rule belongs next to the 744-bucket refusal in SQL. Mapping snake_case to {label, current, previousLabel, previous} is renaming, not computation, so acceptable. The test: no value changes. Null-to-zero or reordering fails.

D4 — Two bounded scans first, benchmark one scan later. I revise my Round 1 "single tagged scan ≈ same cost": engagement's per-period lookback/lookahead means one tagged scan with padding covers the gap between periods. Two bounded branches inside one pipe call; single scan as a measured optimisation (Data Platform).

### Data Platform Architect

(Data Platform Architect — Round 2, run on Claude Opus after Codex and Cursor GPT hit usage limits)
D1: civil-slot join over QA's ordinal spine. QA's own goal ("null on the short side, not stitched to a neighbor") cannot be met by an ordinal spine: placing the null at 02:00 rather than the tail requires knowing which wall-clock hour is missing — only a civil key (day offset + local hour + occurrence) carries that. Madrid previous_period: 23h day (2026-03-29) vs 24h: civil join = 24 rows, 02:00 current null, every other row same wall-clock hour; ordinal spine pairs 03:00 with 02:00 from slot 2 on, null lands at 23:00 — today's alignSeries tail bug moved into SQL. 25h day (2026-10-25): civil = 25 rows, 02:00+02 pairs with previous 02:00, 02:00+01 null partner; ordinal = one hour behind from slot 3. Civil join still yields one ordered list with label/previous_label and row count max(current, previous). Ordinal is right only for explicit instants, where ordinal == elapsed offset. New SQL point: hourly_series cuts buckets from from_at (endpoints.ts:551/:637); with bucket_hours > 1 a DST day shifts every later edge. Date-bounded requests need local-time bucket edges: intDiv(local hour, bucket_hours) per local day, row_number over UTC start for repeated hours; verify rendered query rather than assume toStartOfInterval aligns locally.
D2: two pipes per grain, same schema, counts/engagement separate; contract test that both emit identical slot keys; single series pipe stage 3.
D3: pipe owns grain validation, bucket_hours, closing open hour, shift; BFF column map OK under "no value changes" (no null->0, no reorder, no re-pair).
D4: one call per pipe, two bounded branches; counts may tag both periods in one scan; engagement keeps per-period lookback/lookahead; move to single tagged scan only if it beats two branches on bytes read and p95.

### BFF and Web API Architect

**D1.** Date-bounded hours use a civil full outer join. I revise my Round 1 “current axis” rule to the Data Platform key: day offset + local hour + occurrence. A spring gap sits mid-spine, so that hour stays its own slot. A 23h day shows 24 slots with null on the missing side; a 25h day shows 25 slots with a null partner on the extra occurrence, and the repeated label carries the offset (UX). QA’s index rule would park the mismatch on the tail and mislabel every later hour. Explicit instants pair by elapsed offset (Data Platform): equal duration still allows different wall clocks. Daily stays day index. A present quiet count is 0; null is a missing side or an undefined rate.

**D2.** Counts and engagement stay two pipes with one paired schema. Data Platform and QA are right that an engagement failure must leave counts renderable. UX’s fold couples those failure domains. Shared spine columns (`label`, `previous_label`, `current`, `previous`) make lengths match when both succeed. The public API is a grain switch or QA’s thin facade. One `series` pipe stays stage 3, once that schema exists; UX’s template-weight warning keeps it off stage 1.

**D3.** The pipe validates grain and sets `bucket_hours`. The BFF routes the caller’s grain and maps columns. Span, close, and shift stay in the pipe. The map onto `{label, current, previousLabel, previous}` is the structural rename QA allows and the camelCase step UX allows. `/api/series` stays stable; the chart only formats ticks from the pipe’s `bucket`.

**D4.** One HTTP call per pipe, with two bounded branches inside it. I withdraw the single period-tagged scan for engagement. Counts may tag both windows. Engagement keeps per-period lookback and lookahead on separate branches so a padded union cannot change session attribution (Data Platform). Benchmark a tagged scan before replacing those branches. Bytes match two scans either way; the gain is two data calls where the series path now makes four. Omit the previous branch when `compare` is absent. Shared order: All Time on the current side, close the open hour, then shift.

### QA and Correctness Engineer

**D1 — Hourly pairing.** I adopt **ordinal spine with full-outer null tails** (UX, QA), not civil-slot “same hour on both sides” as the primary rule (BFF). Data Platform’s split (elapsed offset for instants vs day+wall+occurrence for date bounds) is the right **input-mode** detail, but the **chart axis** must be one ordered slot list with `label` / `previous_label` per row—otherwise Madrid 23h/25h days reproducer the today’s tail mislabel without a hard failure. **23h day:** spine = max(current, previous) slots (typically 24); the missing local hour is **null on the short side**, not stitched to a neighbor. **25h day:** 25 slots; repeated civil labels differ by offset/key (UX); extra occurrence gets **null partner** (Data Platform). I **challenge** BFF’s “skipped hour joins the same hour on the other side”—that hides asymmetry; QA wants **wrong labels never, trailing nulls always**.

**D2 — Topology.** **Two pipes per grain** (counts + engagement), **identical paired schema** (QA, Data Platform, BFF)—not one fat row (UX fold). Separate pipes preserve “counts render when engagement fails” (Data Platform, BFF). One `series` pipe is **Stage 3** after parity (BFF, QA `series_trends` facade), not day-one. Folding engagement is a **correctness risk** unless failure modes are explicit 4xx, not silent drop (QA).

**D3 — Grain / bucket_hours / map.** **Pipe** owns span→`bucket_hours`, closure, and spine length; **BFF** only selects endpoint from `grain` and maps columns (BFF, QA)—that map is **not** comparison math. I **challenge** any BFF that still computes `hourWindow` or re-pairs; UX’s “pipe validates grain” is acceptable if refusal is relayed, not if BFF recomputes buckets.

**D4 — Scans.** Ship **two bounded branches / period-tagged dual range** with **engagement lookback preserved per period** (Data Platform, BFF)—do **not** treat single-scan as default (UX). Benchmark tagged single-scan later; acceptance gates on bytes + p95 (Data Platform). Win is **one pairing implementation + fewer hops**, not billing (QA).

---

## Round 3: Convergence (QA and Correctness Engineer, the remaining dissent)

**Round 3 (QA / Correctness)** — I **accept** civil-slot join for **date-bounded** hourly comparison (`date_from`/`date_to` + `tz`, including `previous_period`). My Round 2 requirement was **null on the short side at the wall-clock hour that exists only on one period**, not a neighbor stitched in by position. That is identity, not index: `alignSeries` pairs by index on whatever rows the pipe returns (`series-comparison.ts`), and `series-loader` still does that after `zonedHour` relabeling — so a 23h vs 24h Madrid spring day mis-pairs from 03:00 onward and puts the gap at the tail, not at missing **02:00**. Civil keys (local day + hour + occurrence on fold-back) are the minimal encoding. **Ordinal = elapsed offset from `from_at` remains correct** when both sides are explicit `from_at`/`to_at` (today’s UTC spine in `endpoints.ts`).

**Non-negotiable acceptance tests**

1. **Madrid 2026-03-29 (23h) vs prior period:** 24 rows; only current **02:00** has `previous` null; every other row’s `label`/`previous_label` share the same local clock time.

2. **Madrid 2026-10-25 (25h):** 25 rows; both **02:00** instances pair to prior **02:00** by occurrence; the extra fall hour has the correct null partner.

3. **Slot-key contract + pass-through:** for the same window, counts and engagement hourly pipes emit **identical** slot keys; combined comparison output is ordered with `row_count = max(current, previous)` and the BFF does not change values (no null→0, reorder, or re-pair).

---

## Final synthesis

The panel was unanimous after Round 3.

**1. Destination: option B. The series pipes compare.**

- The daily and hourly series pipes take `compare` and return paired rows themselves.
- Option A, where the BFF asks `compared_window` and calls each series twice, was rejected. It removes the window maths but leaves pairing, relabelling and DST handling in TypeScript, and those are the parts that fail visibly.
- Option C is the rollout order, not a separate design.

**2. Pairing rule (D1). The panel converged from a 2–2 split.**

- **Daily:** pair by day offset. The day counts always match.
- **Hourly, requested as days with `tz`:** pair on a civil-slot key: local day offset, plus local wall-clock hour, plus occurrence. This is a full outer join, ordered by the key.
  - On a 23-hour spring day (Madrid, 2026-03-29, against the day before), the result has 24 rows. The 02:00 row has a null **current** and the previous day's 02:00 as previous. Every other row compares the same wall-clock hour.
  - On a 25-hour autumn day (2026-10-25), the result has 25 rows. The first 02:00 (+02:00) pairs with the previous day's 02:00. The second 02:00 (+01:00) has a null partner. Repeated labels carry the UTC offset so they stay unique.
  - An ordinal spine was rejected. It cannot put the null at the hour that is missing, so it would move today's tail mislabel into SQL.
- **Hourly, requested as explicit instants (`from_at`/`to_at`):** pair by elapsed offset. The ordinal position equals the elapsed offset when both windows are equally long.
- **Null versus zero:**
  - Null means the bucket has no counterpart, or the rate is undefined.
  - A present but quiet count is 0.

**3. Topology (D2).**

- Use two pipes per grain, counts and engagement, with an identical paired schema. An engagement failure must still leave the counts chart renderable.
- A contract test asserts that both pipes emit identical slot keys.
- A single `series` pipe, or a facade, is a stage-3 option, taken only once the schema has proven itself.

**4. Responsibilities (D3).**

- **Pipe:**
  - validates the grain
  - derives `bucket_hours` from the span, next to the 744-bucket refusal
  - converts days to instants in `tz`
  - closes the open hour
  - starts All Time at the first data day
  - shifts the comparison (`comparedWindowSql`)
  - produces local labels
  - pairs the rows
  - computes `bar_percent` per period
- **BFF:**
  - pins the tenant and checks auth
  - checks input format
  - routes on the requested grain
  - passes known refusals on
  - maps snake_case columns to `{label, current, previousLabel, previous}`
- The BFF map is renaming only. The test is that no value changes: no null becomes 0, and no row is reordered or re-paired.

**5. Cost (D4).**

- Make one HTTP call per pipe, with two bounded branches inside it. This cuts the series path from four data calls to two.
- Counts may tag both periods in one scan.
- Engagement keeps its look-back and look-ahead per period, so session attribution cannot change.
- A single tagged scan is adopted only if it beats the two branches on bytes read and p95 latency on the deployed engine.

**6. A new finding: bucket edges across DST (Data Platform, Round 2).**

- `hourly_series` and its engagement sibling cut buckets from `from_at` (`apps/tinybird/src/endpoints.ts`, the hourly series descriptions).
- With `bucket_hours` above 1, a DST day shifts every bucket edge after the change.
- Date-bounded requests need local-time bucket edges: `intDiv(local hour, bucket_hours)` within each local day, with a `row_number()` over the UTC start to tell repeated hours apart.
- Verify the rendered query on the engine rather than assume that `toStartOfInterval` aligns to local time.

**Correction to the Round 3 test list.** QA's tests 1 and 2 put the null on the wrong side.

- On the spring day, the **current** side is null at 02:00, because the hour does not exist that day.
- On the autumn day, only the first 02:00 pairs. The second occurrence has a null partner.

The corrected tests are in the recommendations below.

## Decision framework (RAPID)

- **Recommend:** the panel, as in the synthesis above.
- **Agree:** none.
- **Perform:** the implementing agent, test first.
- **Input:** the panel.
- **Decide:** the owner, on the destination (B) and the staging.

**Decision (2026-12-06):** the owner approved option B with the staging as recommended, and chose not to add `compared_window` to the proxy for now. The series pipes already return the compared day or hour on each row.

**As built (2026-12-06, `feat/pipe-owns-range`).** The build departs from the recommendations below as follows. Review IDs refer to `.docs/reports/review-pipe-owns-range-20261206.md`.

- Stage 3 deleted `comparedWindow`, `closedWindow`, `hourWindow`, `zonedHour` and `alignSeries`. `hourBucket` stays in `apps/dashboard/src/lib/grain.ts`. The UI uses it only to offer the hour grain and to word the "per N hours" label, and it sends no `bucket_hours`. The pipe picks the bucket by the same rule on its own, so the two copies can drift. The owner chose to keep it (2026-12-07).
- The 744-bucket refusal is relayed as a 400 for both hourly pipes (F12).
- An open window closes on one `as_of` that the loader sends to both hourly pipes, so the counts and the engagement end on the same hour (F16, option B). `as_of` is a new pipe parameter.
- Known limits are noted in the pipe descriptions, not fixed. After a half-hour clock change (Lord Howe), the rest of that day's hours start on the half hour (F1). A compared period that would start on a skipped day (Apia, 2011-12-30) starts the day after but ends where it would have, so it is a day shorter and its last day reads nothing (F19).

## Recommendations

1. **Stage 0: characterise the current behaviour.**
   - Freeze today's `/api/series` output as acceptance fixtures for UTC and America/New_York: month end, a leap day, and an open current day.
   - Assert that the pipes' compared windows match `compared_window` for the four compare choices.
2. **Stage 1: daily.**
   - `daily_series` and `daily_engagement_series` take `compare` and return `previous_date` and `previous_*` from `comparedWindowSql`, after the All Time start.
   - `loadSeries` makes one call per pipe for the day grain. The second fetch and `alignSeries` go for the day grain.
3. **Stage 2: hourly.**
   - The hourly pipes accept `date_from`, `date_to`, `tz` and `compare`.
   - In SQL they compute the instants, close the open hour, size the buckets with local-time edges, produce local labels and pair on the civil slot.
   - Required tests:
     - Madrid, 2026-03-29: 24 rows. Only 02:00 has a null current. Every other row has `label` and `previous_label` at the same local time.
     - Madrid, 2026-10-25: 25 rows. The first 02:00 pairs with the previous 02:00. The second has a null previous. The labels carry offsets.
     - With `bucket_hours` above 1 on a DST day, the bucket edges fall on local hours.
     - The 744-bucket refusal is passed on.
     - Counts and engagement emit identical slot keys.
     - The BFF passes values through unchanged.
4. **Stage 3: delete the dashboard's date maths.**
   - Delete `comparedWindow`, `closedWindow`, `hourWindow`, `hourBucket`, `zonedHour` and `alignSeries` from the dashboard.
   - Keep the format checks (`isDay`, `isValidInstant`) and the choice list.
   - Consider a single `series` pipe.
5. **Throughout:**
   - The UI only formats ticks from the pipe's `bucket` and labels.
   - `lint:ui-arithmetic` stays green.

---

## Appendix: Brief

# Panel brief: who owns the dashboard's time-series comparison?

## Owner's constraints (verbatim intent)

- No calculation or non-rendering logic in the UI.
- The Next.js proxy may at most orchestrate, acting as a backend-for-frontend (BFF).
- Ideally all of it lives in the Tinybird endpoints (pipes). "The pipe is the final arbiter; the proxy holds minimal business logic; this makes the pipe portable."

## System

- Tinybird (ClickHouse) pipes are the API. A Next.js dashboard calls them through a server-side proxy (`/api/<pipe>` -> `proxyEndpoint`) that pins the tenant, validates input format, and relays known pipe refusals.
- Already moved into the pipes on this branch:
  - All Time: a date_from before 2010 starts at the tenant/domain's first data day (daily_series, daily_engagement_series, funnel).
  - Named comparison: `compare=previous_period|previous_week|previous_month|previous_year` makes every _comparing_ pipe (KPIs, top lists, funnel, vitals...) compute its own compared window in SQL (calendar shifts with month-end clamping, same local wall clock across DST, equal span). These pipes return one row per item with current and previous_* columns.
  - New `compared_window` pipe: given the same params, returns current_from_at/current_to_at and previous_from/previous_to (days) and previous_from_at/previous_to_at (instants). Reads no data.
- NOT moved yet: the time series (the main Overview chart). Today `/api/series` runs `loadSeries` in the Next.js server:
  1. Picks grain (day/hour). Day -> pipes daily_series + daily_engagement_series (params date_from/date_to/tz). Hour -> hourly_series + hourly_engagement_series which take only instants (from_at/to_at/bucket_hours); the BFF converts local days to UTC instants (`hourWindow`, DST-aware), picks bucket_hours (`hourBucket`), closes an open window at the end of the current hour (`closedWindow`).
  2. If compare is set, computes the compared window in TypeScript (`comparedWindow` — the same logic now in SQL), and calls each series pipe a second time with it.
  3. Relabels hourly buckets from UTC to local wall time (`zonedHour`).
  4. Pairs current and previous points by index (`alignSeries`): point i of current with point i of previous, giving {label, current, previousLabel, previous}.
  5. Picks metric columns, drops engagement trends whose length differs from the counts' length.
- daily_series returns one row per day of the range (zero-filled), columns date, sessions, known, anonymous, pageviews, bar_percent. hourly_series returns one row per bucket with `hour` in UTC.
- Calendar shifts can give windows with different bucket counts? No: compared windows keep the day count (days) or elapsed seconds (instants), so index pairing is length-safe; but across DST an hourly local-day window can be 23 or 25 hours while the compared one is 24 — index pairing then misaligns labels at the tail.

## Options on the table (not exhaustive — propose others)

A. BFF orchestration: loadSeries asks `compared_window` for both windows, then calls the series pipes twice and pairs by index. Deletes TS window maths; pairing/relabel/hour conversion stay in the BFF.
B. Series pipes compare: daily/hourly series pipes accept `compare` and return paired rows themselves (label, value, previous_label, previous_value), local-time labels, bucket choice and day->instant conversion in SQL. BFF just proxies; one call per series.
C. Hybrid / staged: e.g. B for daily first, hourly later; or a single `series` pipe for both grains.

## Questions for the panel

1. Which option (or another) best satisfies the constraints, and why?
2. What must move into SQL (window, bucket size, local labels, pairing, DST mismatch handling), and what may reasonably stay in the BFF?
3. Risks: query cost (two scans vs one), Tinybird template limits, correctness at DST/month ends, testability, migration path and contract changes for the UI.
4. A concrete, staged plan with acceptance tests that would prove it.
   Keep your answer under 600 words. Use role titles, no fictional names.
