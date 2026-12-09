/**
 * Tinybird Endpoint Definitions
 */

import {
  defineEndpoint,
  node,
  t,
  p,
  type InferParams,
  type InferOutputRow,
} from "@tinybirdco/sdk";
import {
  botGuardSql,
  channelSql,
  firstTouchSql,
  firstTouchUtmColumnsSql,
  sessionUtmColumnsSql,
  sessionVisitsSql,
  sourceKeptSql,
  sourceSql,
  visitorCampaignsSql,
  visitorUtmColumnsSql,
} from "./acquisition";
import { visitorClassSql } from "./payload-columns";
import { crossFilterParams, crossFilters } from "./cross-filters";
import { pageLimitSql, searchTextSql } from "./paging";
import { ACQUISITION_NOTE, acquisitionFilterSql, hasPageSql, hasSessionFilterSql, narrowedInSql, PAGE_PARAM_SQL, pageInContextSql, pagePathSql, pageViewsFilterSql, sessionFilterParams, sessionFilterSql } from "./session-filters";
import { browserSql, deviceSql } from "./user-agent";
import { tenantParam, tenantScopeSql, domainParamSql } from "./tenant";
import { textParamSql } from "./text-param";
import { dashboardToken } from "./tokens";
import { type Period, SLOT_ORDER_SQL, type SlotColumn, checkedSlotsSql, checkedWindowSql, hourSlotsSql, hourStepsSql, hourWindowSql, pairedSlotsSql, stepOfSql } from "./hour-slots";
import { tzParam, tzSql } from "./time-zone";
import {
  compareWindowParams,
  comparedWindowSql,
  currentWindowSql,
  daysOnlySql,
  isComparingSql,
  pairedDaysSql,
  previousWindowSql,
  startAtFirstDataSql,
  whenComparingSql,
  windowParams,
} from "./window";

// ============================================================================
// Core Endpoints
// ============================================================================



/**
 * Current visitors - realtime visitor count
 */
const LAST_FIVE_MINUTES = "timestamp >= (now() - interval 5 minute)";

const LAST_THIRTY_MINUTES = "timestamp >= (now() - interval 30 minute)";

const recentHitsFilterSql = (window: string): string => `
            {% if Int32(include_bots, 0) != 1 and String(device, '') != 'bot' %}
            AND is_bot = 0
            {% end %}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}${crossFilters}${sessionFilterSql(window)}`;

const realtimeParams = {
  tenant_id: tenantParam,
  domain: p.string().optional().describe("Filter by domain"),
  ...crossFilterParams,
  ...sessionFilterParams,
};

export const currentVisitors = defineEndpoint("current_visitors", {
  description: `Sessions with a page view in the last five minutes. With page, the sessions that viewed it in those minutes. ${ACQUISITION_NOTE}. Bots excluded unless include_bots=1`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "get_current_visitors",
      sql: `
        SELECT uniqCombined64(session_id) AS sessions
        FROM analytics_hits
        WHERE ${LAST_FIVE_MINUTES}${recentHitsFilterSql(LAST_FIVE_MINUTES)}
      `,
    }),
  ],
  params: realtimeParams,
  output: {
    sessions: t.uint64(),
  },
});

export type CurrentVisitorsParams = InferParams<typeof currentVisitors>;
export type CurrentVisitorsOutput = InferOutputRow<typeof currentVisitors>;

/** Change in a count from the previous period, signed so a fall reads below zero. */
const countChangeSql = (current: string, previous: string): string =>
  `toInt64(${current}) - toInt64(${previous})`;

/** Change in a rate from the previous period, in the rate's own unit, from the rounded figures returned. */
const rateChangeSql = (current: string, previous: string): string => `round(${current} - ${previous}, 2)`;

/**
 * Percentage change from the previous period to the current one. New traffic against an empty
 * previous period reads as 100, and two empty periods as 0.
 */
const growthPercentSql = (current: string, previous: string): string =>
  `multiIf(${previous} = 0 AND ${current} > 0, 100.0, ${previous} = 0, 0.0, round((${current} - ${previous}) * 100.0 / ${previous}, 2))`;

const whenPreviousHasSessionsSql = (figure: string): string => `if(previous_session_count = 0, NULL, ${figure})`;

const withinPeriodSql = (value: string, period: "current" | "previous"): string =>
  `${value} >= (SELECT ${period}_start_at FROM date_calculations) AND ${value} < (SELECT ${period}_end_at FROM date_calculations)`;

const withinEitherPeriodSql = (value: string): string =>
  `((${withinPeriodSql(value, "current")}) OR (${withinPeriodSql(value, "previous")}))`;

/**
 * Per-day visitor states inside one period of date_calculations, tagged with that period. Without a
 * cross filter they come from the hourly visitor state; with one, they are built from the hits in
 * the same shape, so one merge serves both paths.
 */
const visitorStateSql = (period: "current" | "previous"): string => `
        {% if defined(location) or defined(device) or defined(browser) or ${hasSessionFilterSql} %}
        SELECT
            toDate(toTimeZone(timestamp, ${tzSql})) AS date,
            '${period}' AS period,
            ${visitorClassSql} AS visitor_class,
            uniqCombined64State(visitor_key) AS visitors_state,
            uniqCombined64State(session_id) AS sessions_state,
            countState() AS hits_state
        FROM analytics_hits
        WHERE timestamp >= (SELECT ${period}_start_at FROM date_calculations)
            AND timestamp < (SELECT ${period}_end_at FROM date_calculations)
            {% if Int32(include_bots, 0) != 1 and String(device, '') != 'bot' %}
            AND is_bot = 0
            {% end %}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}${crossFilters}${pageViewsFilterSql}${acquisitionFilterSql([withinPeriodSql("timestamp", period)])}
        GROUP BY date, period, visitor_class
        {% else %}
        SELECT
            toDate(toTimeZone(bucket, ${tzSql})) AS date,
            '${period}' AS period,
            visitor_class,
            uniqCombined64MergeState(visitors) AS visitors_state,
            uniqCombined64MergeState(visits) AS sessions_state,
            countMergeState(hits) AS hits_state
        FROM visitor_state_hourly_mv
        WHERE bucket >= (SELECT ${period}_start_at FROM date_calculations)
            AND bucket < (SELECT ${period}_end_at FROM date_calculations)
            {% if Int32(include_bots, 0) != 1 %}
            AND is_bot = 0
            {% end %}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}
        GROUP BY date, period, visitor_class
        {% end %}
      `;

/**
 * Visitor counts - known, anonymous and legacy visitors and sessions over a range of days read in tz, with the
 * period it is compared with (the days or window given by the compare params, else the equal-length period
 * before it), its change and growth, and the consented share. Read from the daily visitor state,
 * or from the hits when a cross filter is set. Bots are left out unless include_bots=1.
 */
export const visitorCounts = defineEndpoint("visitor_counts", {
  description:
    `Known visitors, anonymous visitors (person-days), legacy visitors and sessions over a range of days read in tz, with the previous period (the days or window given by the compare params, else the equal-length period before), the change from it (count), growth and consented share. With page, only the sessions and visitors that viewed that page. Bots excluded unless include_bots=1. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "date_calculations",
      description: "The range and the period it is compared with: the one asked for, or the equal-length period before it",
      sql: `
        SELECT
            {% if defined(date_from) %} toDate({{ String(date_from, description="First day, inclusive, read in tz") }}) {% else %} today() - 6 {% end %} AS current_start,
            {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end,
            dateDiff('day', current_start, current_end) + 1 AS period_days,
            current_start - period_days AS previous_start,
${comparedWindowSql}
      `,
    }),
    node({
      name: "current_state",
      description: "Per-day visitor states inside the range",
      sql: visitorStateSql("current"),
    }),
    node({
      name: "previous_state",
      description: "Per-day visitor states inside the period the range is compared with",
      sql: visitorStateSql("previous"),
    }),
    node({
      name: "state_in_range",
      description: "Both periods, each scanned on its own so they may lie apart or overlap",
      sql: `
        SELECT * FROM current_state
        UNION ALL
        SELECT * FROM previous_state
      `,
    }),
    node({
      name: "period_counts",
      sql: `
        SELECT
            uniqCombined64MergeIf(visitors_state, visitor_class = 'known' AND period = 'current') AS known_visitors,
            uniqCombined64MergeIf(visitors_state, visitor_class = 'daily' AND period = 'current') AS anonymous_visitors,
            uniqCombined64MergeIf(visitors_state, visitor_class = 'legacy' AND period = 'current') AS legacy_visitors,
            uniqCombined64MergeIf(sessions_state, period = 'current') AS sessions,
            uniqCombined64MergeIf(sessions_state, visitor_class = 'known' AND period = 'current') AS known_sessions,
            uniqCombined64MergeIf(visitors_state, visitor_class = 'known' AND period = 'previous') AS previous_known_visitors,
            uniqCombined64MergeIf(visitors_state, visitor_class = 'daily' AND period = 'previous') AS previous_anonymous_visitors,
            uniqCombined64MergeIf(sessions_state, period = 'previous') AS previous_sessions
        FROM state_in_range
      `,
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            known_visitors,
            anonymous_visitors,
            legacy_visitors,
            sessions,
            round(if(sessions = 0, 0, known_sessions * 100.0 / sessions), 2) AS consented_sessions_percent,
            previous_known_visitors,
            previous_anonymous_visitors,
            previous_sessions,
            ${growthPercentSql("known_visitors", "previous_known_visitors")} AS known_visitors_growth_percent,
            ${growthPercentSql("anonymous_visitors", "previous_anonymous_visitors")} AS anonymous_visitors_growth_percent,
            ${growthPercentSql("sessions", "previous_sessions")} AS sessions_growth_percent,
            ${countChangeSql("known_visitors", "previous_known_visitors")} AS known_visitors_change,
            ${countChangeSql("anonymous_visitors", "previous_anonymous_visitors")} AS anonymous_visitors_change,
            ${countChangeSql("sessions", "previous_sessions")} AS sessions_change
        FROM period_counts
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Filter by domain"),
    date_from: p.string().optional().describe("First day, inclusive, read in tz"),
    date_to: p.string().optional().describe("Last day, inclusive, read in tz"),
    ...crossFilterParams,
    ...sessionFilterParams,
    ...tzParam,
    ...windowParams,
    ...compareWindowParams,
  },
  output: {
    known_visitors: t.uint64(),
    anonymous_visitors: t.uint64(),
    legacy_visitors: t.uint64(),
    sessions: t.uint64(),
    consented_sessions_percent: t.float64(),
    previous_known_visitors: t.uint64(),
    previous_anonymous_visitors: t.uint64(),
    previous_sessions: t.uint64(),
    known_visitors_growth_percent: t.float64(),
    anonymous_visitors_growth_percent: t.float64(),
    sessions_growth_percent: t.float64(),
    known_visitors_change: t.int64(),
    anonymous_visitors_change: t.int64(),
    sessions_change: t.int64(),
  },
});

export type VisitorCountsParams = InferParams<typeof visitorCounts>;
export type VisitorCountsOutput = InferOutputRow<typeof visitorCounts>;

const ISO_INSTANT = "'%Y-%m-%dT%H:%i:%SZ'";

/**
 * Compared window - the window a request covers and the one it is compared with, worked out exactly as
 * the comparing endpoints work them out, so a reader can show both without date arithmetic of its own.
 */
export const comparedWindow = defineEndpoint("compared_window", {
  description:
    "The window a request covers and the window it is compared with, as the comparing endpoints read them: days in tz or exact instants, compared by compare (previous_period, previous_week, previous_month or previous_year), by the compared bounds, or else with the equal-length period right before. Reads no data",
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "date_calculations",
      description: "The range and the period it is compared with",
      sql: `
        SELECT
            {% if defined(date_from) %} toDate({{ String(date_from, description="First day, inclusive") }}) {% else %} today() - 6 {% end %} AS current_start,
            {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive") }}) {% else %} today() {% end %} AS current_end,
            current_start - (dateDiff('day', current_start, current_end) + 1) AS previous_start,
${comparedWindowSql}
      `,
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            formatDateTime(current_start_at, ${ISO_INSTANT}, 'UTC') AS current_from_at,
            formatDateTime(current_end_at, ${ISO_INSTANT}, 'UTC') AS current_to_at,
            toString(toDate(previous_start_at, ${tzSql})) AS previous_from,
            toString(toDate(subtractSeconds(previous_end_at, 1), ${tzSql})) AS previous_to,
            formatDateTime(previous_start_at, ${ISO_INSTANT}, 'UTC') AS previous_from_at,
            formatDateTime(previous_end_at, ${ISO_INSTANT}, 'UTC') AS previous_to_at
        FROM date_calculations
      `,
    }),
  ],
  params: {
    date_from: p.string().optional().describe("First day, inclusive"),
    date_to: p.string().optional().describe("Last day, inclusive"),
    include_previous_period: p.string().optional().describe("Include previous period"),
    ...tzParam,
    ...windowParams,
    ...compareWindowParams,
  },
  output: {
    current_from_at: t.string(),
    current_to_at: t.string(),
    previous_from: t.string(),
    previous_to: t.string(),
    previous_from_at: t.string(),
    previous_to_at: t.string(),
  },
});

export type ComparedWindowParams = InferParams<typeof comparedWindow>;
export type ComparedWindowOutput = InferOutputRow<typeof comparedWindow>;

/**
 * Per session, with a page in context: whether it viewed the page (only those count towards the page's figures),
 * whether it started on the page (a landing; its bounce counts towards the page's bounce rate, as on the entry pages
 * report), whether it ended there (an exit, as on the exit pages report) and how many times it viewed the page.
 * Without one every session counts and its bounce too, none exits and every view is a page view.
 */
const pageEdgesSql = `
            {% if ${hasPageSql} %}
            toUInt8(countIf(${pageInContextSql}) > 0) AS viewed_page,
            toUInt8(${pagePathSql("argMin(pathname, timestamp)")} = ${pagePathSql(PAGE_PARAM_SQL)}) AS bounce_counted,
            toUInt8(${pagePathSql("argMax(pathname, timestamp)")} = ${pagePathSql(PAGE_PARAM_SQL)}) AS is_exit,
            countIf(${pageInContextSql}) AS page_views,
            {% else %}
            toUInt8(1) AS viewed_page,
            toUInt8(1) AS bounce_counted,
            toUInt8(0) AS is_exit,
            count() AS page_views,
            {% end %}`;

/** A bounce rate: zero for no sessions as before, but with a page in context none when no session started on it. */
const pageBounceRateSql = (bounces: string, sessions: string): string =>
  `if(${sessions} = 0, {% if ${hasPageSql} %} CAST(NULL AS Nullable(Float64)) {% else %} toNullable(0.0) {% end %}, toNullable(round(${bounces} * 100.0 / ${sessions}, 2)))`;

/** A rate only a page in context has, such as the share of its sessions that ended on it; none without a page. */
const pageRateSql = (part: string, whole: string): string =>
  `{% if ${hasPageSql} %} if(${whole} = 0, CAST(NULL AS Nullable(Float64)), toNullable(round(${part} * 100.0 / ${whole}, 2))) {% else %} CAST(NULL AS Nullable(Float64)) {% end %}`;

const whenBothRatesSql = (rate: string, figure: string): string =>
  `if(isNull(${rate}) OR isNull(previous_${rate}), NULL, ${figure})`;

/**
 * Engagement - page views, pages per session, bounce rate and average session length over a range of days
 * read in tz, weighted by session, with the period it is compared with (the days or window given by the compare
 * params, else the equal-length period before it), the change from it and growth. Sessions that cross a
 * local midnight count once. Bots are left out unless include_bots=1.
 */
export const engagement = defineEndpoint("engagement", {
  description:
    `Page views, pages per session, bounce rate (percent) and average session seconds over a range of days read in tz, weighted by session, with the previous period (the days or window given by the compare params, else the equal-length period before), the change from it (pageviews as a count, rates in percentage points, session length in seconds) and growth. With page: the views of that page, the sessions that viewed it measured whole, the page's bounce rate as entry_pages gives it (of the sessions that started on it, those that bounced; none when no session did) its exit rate as exit_pages gives it (of the sessions that viewed it, those that ended on it) and its entry rate (of the sessions that viewed it, those that started on it, as entry_pages counts them; the share of its (entry) path on paths_to_page) and its landing share (of every session in scope, under the other filters but not narrowed by the page, those that started on it); exit rates, entry rates and landing shares are null without page. Bots excluded unless include_bots=1. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "date_calculations",
      description: "The range and the period it is compared with: the one asked for, or the equal-length period before it",
      sql: `
        SELECT
            {% if defined(date_from) %} toDate({{ String(date_from, description="First day, inclusive, read in tz") }}) {% else %} today() - 6 {% end %} AS current_start,
            {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end,
            dateDiff('day', current_start, current_end) + 1 AS period_days,
            current_start - period_days AS previous_start,
${comparedWindowSql}
      `,
    }),
    node({
      name: "engaged_sessions",
      description: "Sessions where the visitor did something besides view pages. Automatic web vitals do not count.",
      sql: `
        SELECT DISTINCT tenant_id, session_id
        FROM analytics_events
        WHERE action NOT IN ('page_hit', 'web_vital')
            AND ${withinEitherPeriodSql("timestamp")}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}
      `,
    }),
    node({
      name: "sessions",
      description:
        "One row per session seen in either period, placed in each period that holds its first page view: the periods may lie apart or overlap. A page does not narrow it, so the page's landings can be set against every session in scope",
      sql: `
        SELECT
            session_id,
            toUInt8(${withinPeriodSql("min(timestamp)", "current")}) AS in_current,
            toUInt8(${withinPeriodSql("min(timestamp)", "previous")}) AS in_previous,
            count() AS session_pageviews,${pageEdgesSql}
            toUInt32(max(timestamp)) - toUInt32(min(timestamp)) AS duration_sec,
            toUInt8(count() = 1 AND (tenant_id, session_id) NOT IN (SELECT tenant_id, session_id FROM engaged_sessions)) AS is_bounce
        FROM analytics_hits
        WHERE ${withinEitherPeriodSql("timestamp")}
            {% if Int32(include_bots, 0) != 1 and String(device, '') != 'bot' %}
            AND is_bot = 0
            {% end %}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}${crossFilters}${acquisitionFilterSql([withinEitherPeriodSql("timestamp")])}
        GROUP BY session_id, tenant_id, domain
      `,
    }),
    node({
      name: "period_totals",
      description: "Each period's figures over the sessions that viewed the page in context, and every session in scope",
      sql: `
        SELECT
            countIf(in_current = 1 AND viewed_page = 1) AS session_count,
            countIf(in_current = 1) AS scope_session_count,
            sumIf(page_views, in_current = 1) AS pageviews,
            sumIf(session_pageviews, in_current = 1 AND viewed_page = 1) AS session_pageviews_total,
            countIf(in_current = 1 AND bounce_counted = 1) AS bounce_session_count,
            sumIf(is_bounce, in_current = 1 AND bounce_counted = 1) AS bounces,
            sumIf(is_exit, in_current = 1) AS exits,
            sumIf(duration_sec, in_current = 1 AND viewed_page = 1) AS duration_total,
            countIf(in_previous = 1 AND viewed_page = 1) AS previous_session_count,
            countIf(in_previous = 1) AS previous_scope_session_count,
            sumIf(page_views, in_previous = 1) AS previous_pageviews,
            countIf(in_previous = 1 AND bounce_counted = 1) AS previous_bounce_session_count,
            sumIf(is_bounce, in_previous = 1 AND bounce_counted = 1) AS previous_bounces,
            sumIf(is_exit, in_previous = 1) AS previous_exits,
            sumIf(duration_sec, in_previous = 1 AND viewed_page = 1) AS previous_duration_total
        FROM sessions
      `,
    }),
    node({
      name: "rates",
      sql: `
        SELECT
            pageviews,
            round(if(session_count = 0, 0, session_pageviews_total * 1.0 / session_count), 2) AS views_per_session,
            ${pageBounceRateSql("bounces", "bounce_session_count")} AS bounce_rate_percent,
            ${pageRateSql("exits", "session_count")} AS exit_rate_percent,
            ${pageRateSql("bounce_session_count", "session_count")} AS entry_rate_percent,
            ${pageRateSql("bounce_session_count", "scope_session_count")} AS landing_share_percent,
            round(if(session_count = 0, 0, duration_total * 1.0 / session_count), 2) AS avg_session_sec,
            previous_pageviews,
            previous_session_count,
            ${pageBounceRateSql("previous_bounces", "previous_bounce_session_count")} AS previous_bounce_rate_percent,
            ${pageRateSql("previous_exits", "previous_session_count")} AS previous_exit_rate_percent,
            ${pageRateSql("previous_bounce_session_count", "previous_session_count")} AS previous_entry_rate_percent,
            ${pageRateSql("previous_bounce_session_count", "previous_scope_session_count")} AS previous_landing_share_percent,
            round(if(previous_session_count = 0, 0, previous_duration_total * 1.0 / previous_session_count), 2) AS previous_avg_session_sec
        FROM period_totals
      `,
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            pageviews,
            views_per_session,
            bounce_rate_percent,
            exit_rate_percent,
            entry_rate_percent,
            landing_share_percent,
            avg_session_sec,
            previous_pageviews,
            previous_bounce_rate_percent,
            previous_exit_rate_percent,
            previous_entry_rate_percent,
            previous_landing_share_percent,
            previous_avg_session_sec,
            ${growthPercentSql("pageviews", "previous_pageviews")} AS pageviews_growth_percent,
            ${whenPreviousHasSessionsSql(whenBothRatesSql("bounce_rate_percent", growthPercentSql("bounce_rate_percent", "previous_bounce_rate_percent")))} AS bounce_rate_growth_percent,
            ${whenPreviousHasSessionsSql(whenBothRatesSql("exit_rate_percent", growthPercentSql("exit_rate_percent", "previous_exit_rate_percent")))} AS exit_rate_growth_percent,
            ${whenPreviousHasSessionsSql(whenBothRatesSql("entry_rate_percent", growthPercentSql("entry_rate_percent", "previous_entry_rate_percent")))} AS entry_rate_growth_percent,
            ${whenBothRatesSql("landing_share_percent", growthPercentSql("landing_share_percent", "previous_landing_share_percent"))} AS landing_share_growth_percent,
            ${whenPreviousHasSessionsSql(growthPercentSql("avg_session_sec", "previous_avg_session_sec"))} AS avg_session_sec_growth_percent,
            ${countChangeSql("pageviews", "previous_pageviews")} AS pageviews_change,
            ${whenPreviousHasSessionsSql(whenBothRatesSql("bounce_rate_percent", rateChangeSql("bounce_rate_percent", "previous_bounce_rate_percent")))} AS bounce_rate_change,
            ${whenPreviousHasSessionsSql(whenBothRatesSql("exit_rate_percent", rateChangeSql("exit_rate_percent", "previous_exit_rate_percent")))} AS exit_rate_change,
            ${whenPreviousHasSessionsSql(whenBothRatesSql("entry_rate_percent", rateChangeSql("entry_rate_percent", "previous_entry_rate_percent")))} AS entry_rate_change,
            ${whenBothRatesSql("landing_share_percent", rateChangeSql("landing_share_percent", "previous_landing_share_percent"))} AS landing_share_change,
            ${whenPreviousHasSessionsSql(rateChangeSql("avg_session_sec", "previous_avg_session_sec"))} AS avg_session_sec_change
        FROM rates
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Filter by domain"),
    date_from: p.string().optional().describe("First day, inclusive, read in tz"),
    date_to: p.string().optional().describe("Last day, inclusive, read in tz"),
    ...crossFilterParams,
    ...sessionFilterParams,
    ...tzParam,
    ...windowParams,
    ...compareWindowParams,
  },
  output: {
    pageviews: t.uint64(),
    views_per_session: t.float64(),
    bounce_rate_percent: t.float64().nullable(),
    exit_rate_percent: t.float64().nullable(),
    entry_rate_percent: t.float64().nullable(),
    landing_share_percent: t.float64().nullable(),
    avg_session_sec: t.float64(),
    previous_pageviews: t.uint64(),
    previous_bounce_rate_percent: t.float64().nullable(),
    previous_exit_rate_percent: t.float64().nullable(),
    previous_entry_rate_percent: t.float64().nullable(),
    previous_landing_share_percent: t.float64().nullable(),
    previous_avg_session_sec: t.float64(),
    pageviews_growth_percent: t.float64(),
    bounce_rate_growth_percent: t.float64().nullable(),
    exit_rate_growth_percent: t.float64().nullable(),
    entry_rate_growth_percent: t.float64().nullable(),
    landing_share_growth_percent: t.float64().nullable(),
    avg_session_sec_growth_percent: t.float64().nullable(),
    pageviews_change: t.int64(),
    bounce_rate_change: t.float64().nullable(),
    exit_rate_change: t.float64().nullable(),
    entry_rate_change: t.float64().nullable(),
    landing_share_change: t.float64().nullable(),
    avg_session_sec_change: t.float64().nullable(),
  },
});

export type EngagementParams = InferParams<typeof engagement>;
export type EngagementOutput = InferOutputRow<typeof engagement>;

const chosenMetricSql = (alias: string): string => `multiIf(
                {{ String(metric, 'sessions', description="sessions, known, anonymous or pageviews") }} = 'known', ${alias}.known_count,
                {{ String(metric, 'sessions') }} = 'anonymous', ${alias}.anonymous_count,
                {{ String(metric, 'sessions') }} = 'pageviews', ${alias}.pageviews_count,
                ${alias}.sessions_count
            )`;

/**
 * Daily series - one value per day of the range, read in tz, for the chosen metric (sessions, known visitors,
 * anonymous visitors or pageviews), with each day's bar as a percentage of the busiest day. Days
 * without traffic are zero. A comparing request pairs each day with the day at the same place in the
 * compared period, worked out as compared_window does after All Time starts at the first data day.
 * Bots are left out unless include_bots=1.
 */
export const dailySeries = defineEndpoint("daily_series", {
  description:
    `One value per day, read in tz, for metric = sessions, known, anonymous or pageviews, with bar_percent against the busiest day. With page, the views of that page and the sessions and visitors that viewed it that day. With compare (or the compared bounds) each day also carries the day at the same place in the compared period, as previous_date and previous_*. A compared period that would start on a day the zone skipped (Pacific/Apia, 2011-12-30) starts the day after but ends where it would have, so each day pairs one day later and the last compared day reads nothing. Bots excluded unless include_bots=1. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "date_calculations",
      description: "The range and the period it is compared with",
      sql: `
        ${daysOnlySql}
        SELECT
            ${startAtFirstDataSql},
            {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end,
            current_start - (dateDiff('day', current_start, current_end) + 1) AS previous_start,
${comparedWindowSql}
      `,
    }),
    node({
      name: "current_state",
      description: "Per-day visitor states inside the range",
      sql: visitorStateSql("current"),
    }),
    node({
      name: "previous_state",
      description: "Per-day visitor states inside the period the range is compared with",
      sql: visitorStateSql("previous"),
    }),
    node({
      name: "per_day",
      description: "Every metric per day of each period, each period scanned on its own so they may overlap",
      sql: `
        SELECT
            period,
            date,
            uniqCombined64Merge(sessions_state) AS sessions_count,
            uniqCombined64MergeIf(visitors_state, visitor_class = 'known') AS known_count,
            uniqCombined64MergeIf(visitors_state, visitor_class = 'daily') AS anonymous_count,
            countMerge(hits_state) AS pageviews_count
        FROM (
            SELECT * FROM current_state
            {% if ${isComparingSql} %} UNION ALL SELECT * FROM previous_state {% end %}
        )
        GROUP BY period, date
      `,
    }),
    node({
      name: "days",
      description: "Every day of the range, so quiet days show zero, with the day it is compared with",
      sql: pairedDaysSql,
    }),
    node({
      name: "values",
      sql: `
        SELECT
            d.date AS date,
            d.previous_date AS previous_date,
            ${chosenMetricSql("c")} AS value,
            c.sessions_count AS sessions,
            c.known_count AS known,
            c.anonymous_count AS anonymous,
            c.pageviews_count AS pageviews,
            ${whenComparingSql(chosenMetricSql("p"), "UInt64")} AS previous_value,
            ${whenComparingSql("p.sessions_count", "UInt64")} AS previous_sessions,
            ${whenComparingSql("p.known_count", "UInt64")} AS previous_known,
            ${whenComparingSql("p.anonymous_count", "UInt64")} AS previous_anonymous,
            ${whenComparingSql("p.pageviews_count", "UInt64")} AS previous_pageviews
        FROM days d
        LEFT JOIN (SELECT * FROM per_day WHERE period = 'current') c ON d.date = c.date
        {% if ${isComparingSql} %}
        LEFT JOIN (SELECT * FROM per_day WHERE period = 'previous') p ON d.previous_date = p.date
        {% end %}
      `,
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            date,
            value,
            round(if(max(value) OVER () = 0, 0, value * 100.0 / max(value) OVER ()), 2) AS bar_percent,
            sessions,
            known,
            anonymous,
            pageviews,
            previous_date,
            previous_value,
            previous_sessions,
            previous_known,
            previous_anonymous,
            previous_pageviews
        FROM values
        ORDER BY date
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Filter by domain"),
    date_from: p.string().optional().describe("First day, inclusive, read in tz"),
    date_to: p.string().optional().describe("Last day, inclusive, read in tz"),
    metric: p.string().optional("sessions").describe("sessions, known, anonymous or pageviews"),
    ...crossFilterParams,
    ...sessionFilterParams,
    ...tzParam,
    ...compareWindowParams,
  },
  output: {
    date: t.date(),
    value: t.uint64(),
    bar_percent: t.float64(),
    sessions: t.uint64(),
    known: t.uint64(),
    anonymous: t.uint64(),
    pageviews: t.uint64(),
    previous_date: t.date().nullable(),
    previous_value: t.uint64().nullable(),
    previous_sessions: t.uint64().nullable(),
    previous_known: t.uint64().nullable(),
    previous_anonymous: t.uint64().nullable(),
    previous_pageviews: t.uint64().nullable(),
  },
});

export type DailySeriesParams = InferParams<typeof dailySeries>;
export type DailySeriesOutput = InferOutputRow<typeof dailySeries>;

/**
 * Hourly series - one value per bucket of hours, for the same metrics as daily_series. A range of whole days is
 * read on the local clock of tz: buckets start at local midnight, hours are labelled with their local time and a
 * day has 23 or 25 hours when the clocks change. Exact instants (from_at, to_at) are cut into buckets from from_at.
 * Hours are rolled up from the hits at read time, so the window is capped at 744 buckets to keep the scan small.
 * Each hour counts its own distinct sessions and visitors, so the hours can add up to more than the day. Bots are
 * left out unless include_bots=1.
 */
const hourHitsSql = (period: Period): string => `
        SELECT
            '${period}' AS period,
            ${stepOfSql("timestamp", period)} AS k,
            uniqCombined64State(session_id) AS sessions_state,
            uniqCombined64StateIf(visitor_key, ${visitorClassSql} = 'known') AS known_state,
            uniqCombined64StateIf(visitor_key, ${visitorClassSql} = 'daily') AS anonymous_state,
            countState() AS hits_state
        FROM analytics_hits
        WHERE ${checkedWindowSql} AND ${withinPeriodSql("timestamp", period)}
            {% if Int32(include_bots, 0) != 1 and String(device, '') != 'bot' %}
            AND is_bot = 0
            {% end %}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}${crossFilters}${pageViewsFilterSql}${acquisitionFilterSql([withinPeriodSql("timestamp", period)])}
        GROUP BY k`;

const COUNT_COLUMNS: readonly SlotColumn[] = [
  { name: "value", type: "UInt64", sql: chosenMetricSql },
  { name: "sessions", type: "UInt64", sql: (perSlot) => `${perSlot}.sessions_count` },
  { name: "known", type: "UInt64", sql: (perSlot) => `${perSlot}.known_count` },
  { name: "anonymous", type: "UInt64", sql: (perSlot) => `${perSlot}.anonymous_count` },
  { name: "pageviews", type: "UInt64", sql: (perSlot) => `${perSlot}.pageviews_count` },
];

export const hourlySeries = defineEndpoint("hourly_series", {
  description:
    `One value per bucket of hours for metric = sessions, known, anonymous or pageviews, with bar_percent against the busiest bucket. Whole days (date_from, date_to) are read on the local clock of tz, labelled in local time, with buckets of bucket_hours from local midnight (one hour up to 200 bars, else four); exact instants (from_at inclusive, to_at exclusive, ISO 8601) win when given and are cut from from_at. Local hours are whole hours from local midnight, so after a clock change of half an hour (Australia/Lord_Howe) the rest of that day's hours start on the half hour. Compared days that would start on a day the zone skipped (Pacific/Apia, 2011-12-30) start the day after but end where they would have, so each hour pairs one day later and the last compared day reads nothing. At most 744 buckets. Each session or visitor counts once per bucket. With page, the views of that page and the sessions and visitors that viewed it in the bucket. Bots excluded unless include_bots=1. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "date_calculations",
      description: "The window and bucket size, refused when the bucket is not 1 to 24 hours or the window holds more than 744 buckets",
      sql: hourWindowSql,
    }),
    node({
      name: "hour_steps",
      description: "Every hour of the window with the slot it belongs to",
      sql: hourStepsSql,
    }),
    node({
      name: "hour_slots",
      description: "Every slot with its start and its local label",
      sql: hourSlotsSql,
    }),
    node({
      name: "checked_slots",
      description: "Refuses a window that would show more than 744 slots, counting both periods",
      sql: checkedSlotsSql,
    }),
    node({
      name: "current_hits",
      description: "Every metric per hour of the window, from the hits",
      sql: hourHitsSql("current"),
    }),
    node({
      name: "previous_hits",
      description: "Every metric per hour of the window it is compared with, from the hits",
      sql: hourHitsSql("previous"),
    }),
    node({
      name: "per_slot",
      description: "Every metric per slot",
      sql: `
        SELECT
            s.period AS period,
            s.day_offset AS day_offset,
            s.bucket AS bucket,
            s.occurrence AS occurrence,
            uniqCombined64Merge(h.sessions_state) AS sessions_count,
            uniqCombined64Merge(h.known_state) AS known_count,
            uniqCombined64Merge(h.anonymous_state) AS anonymous_count,
            countMerge(h.hits_state) AS pageviews_count
        FROM hour_steps s
        INNER JOIN (
            SELECT * FROM current_hits
            {% if ${isComparingSql} %} UNION ALL SELECT * FROM previous_hits {% end %}
        ) h ON s.period = h.period AND s.k = h.k
        GROUP BY period, day_offset, bucket, occurrence
      `,
    }),
    node({
      name: "values",
      sql: pairedSlotsSql(COUNT_COLUMNS),
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            hour,
            label,
            value,
            if(isNull(value), NULL, round(if(max(value) OVER () = 0, 0, value * 100.0 / max(value) OVER ()), 2)) AS bar_percent,
            sessions,
            known,
            anonymous,
            pageviews,
            previous_hour,
            previous_label,
            previous_value,
            previous_sessions,
            previous_known,
            previous_anonymous,
            previous_pageviews
        FROM values
        ${SLOT_ORDER_SQL}
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Filter by domain"),
    date_from: p.string().optional().describe("First day, inclusive, read in tz"),
    date_to: p.string().optional().describe("Last day, inclusive, read in tz"),
    from_at: p.string().optional().describe("First instant, inclusive, ISO 8601 such as 2026-11-10T05:00:00Z; replaces the days"),
    to_at: p.string().optional().describe("Last instant, exclusive, ISO 8601; the end of the current hour when missing"),
    as_of: windowParams.as_of,
    bucket_hours: p.int32().optional().describe("Hours per bucket, 1 to 24; from local midnight for days, from from_at for instants, so the last one may be shorter"),
    metric: p.string().optional("sessions").describe("sessions, known, anonymous or pageviews"),
    ...crossFilterParams,
    ...sessionFilterParams,
    ...tzParam,
    ...compareWindowParams,
  },
  output: {
    hour: t.dateTime().nullable(),
    label: t.string(),
    value: t.uint64().nullable(),
    bar_percent: t.float64().nullable(),
    sessions: t.uint64().nullable(),
    known: t.uint64().nullable(),
    anonymous: t.uint64().nullable(),
    pageviews: t.uint64().nullable(),
    previous_hour: t.dateTime().nullable(),
    previous_label: t.string().nullable(),
    previous_value: t.uint64().nullable(),
    previous_sessions: t.uint64().nullable(),
    previous_known: t.uint64().nullable(),
    previous_anonymous: t.uint64().nullable(),
    previous_pageviews: t.uint64().nullable(),
  },
});

export type HourlySeriesParams = InferParams<typeof hourlySeries>;
export type HourlySeriesOutput = InferOutputRow<typeof hourlySeries>;

/** From a day before a period to a day after it, so sessions can be looked up and followed past its edges. */
const aroundPeriodSql = (period: "current" | "previous"): string =>
  `(timestamp >= (SELECT ${period}_start_at - INTERVAL 1 DAY FROM date_calculations)
                AND timestamp < (SELECT ${period}_end_at + INTERVAL 1 DAY FROM date_calculations))`;

/** Sessions that did something besides view pages, around one period, tagged with it. Automatic web vitals do not count. */
const periodEngagedSql = (period: Period, placement: "date" | "k"): string => `
        SELECT DISTINCT '${period}' AS period, tenant_id, session_id
        FROM analytics_events
        WHERE ${placement === "k" ? `${checkedWindowSql} AND ` : ""}action NOT IN ('page_hit', 'web_vital')
            AND ${aroundPeriodSql(period)}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}`;

/** The engaged sessions around each period read, apart, so a session's bounce is decided within its own period. */
const engagedSessionsSql = (placement: "date" | "k"): string => `${periodEngagedSql("current", placement)}
        {% if ${isComparingSql} %} UNION ALL ${periodEngagedSql("previous", placement)} {% end %}
      `;

/**
 * One row per session that began inside a period, placed by its first page view: on its local day, or in its hour. A
 * page does not narrow it, so the page's landings can be set against every session in scope.
 */
const periodSessionsSql = (period: Period, placement: "date" | "k"): string => `
        SELECT
            '${period}' AS period,
            ${placement === "date" ? `toDate(toTimeZone(min(timestamp), ${tzSql}))` : stepOfSql("min(timestamp)", period)} AS ${placement},${pageEdgesSql}
            toUInt32(max(timestamp)) - toUInt32(min(timestamp)) AS duration_sec,
            toUInt8(count() = 1 AND (tenant_id, session_id) NOT IN (SELECT tenant_id, session_id FROM engaged_sessions WHERE period = '${period}')) AS is_bounce
        FROM analytics_hits
        WHERE ${placement === "k" ? `${checkedWindowSql} AND ` : ""}${aroundPeriodSql(period)}
            {% if Int32(include_bots, 0) != 1 and String(device, '') != 'bot' %}
            AND is_bot = 0
            {% end %}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}${crossFilters}${acquisitionFilterSql([withinPeriodSql("timestamp", period)])}
        GROUP BY session_id, tenant_id, domain
        HAVING ${withinPeriodSql("min(timestamp)", period)}
      `;

const bounceRateSql = (alias: string): string =>
  `if(${alias}.bounce_session_count = 0, NULL, round(${alias}.bounces * 100.0 / ${alias}.bounce_session_count, 2))`;

const slotPageRateSql =
  (part: string, whole: string) =>
  (alias: string): string =>
    pageRateSql(`${alias}.${part}`, `${alias}.${whole}`);

const exitRateSql = slotPageRateSql("exits", "session_count");

const entryRateSql = slotPageRateSql("bounce_session_count", "session_count");

const landingShareSql = slotPageRateSql("bounce_session_count", "scope_session_count");

const avgSessionSql = (alias: string): string =>
  `if(${alias}.session_count = 0, NULL, round(${alias}.duration_total * 1.0 / ${alias}.session_count, 2))`;

/**
 * Daily engagement series - bounce rate and average session length per day of the range, read from
 * the raw hits and events. A session belongs to the day of its first page view and counts once; a
 * session that began before the range (looked up a day back) is left out rather than counted by its
 * tail. Days without traffic have no rate or average. A comparing request pairs each day with the day
 * at the same place in the compared period, which is read the same way on its own. Bots are left out
 * unless include_bots=1.
 */
export const dailyEngagementSeries = defineEndpoint("daily_engagement_series", {
  description:
    `Bounce rate (percent) and average session seconds per day of a range read in tz, from the raw hits, with each session on the day of its first page view. With page: the sessions that viewed that page, its bounce rate (of the sessions that started on it), its exit rate (of the sessions that viewed it, those that ended on it), its entry rate (of the sessions that viewed it, those that started on it) and its landing share (of every session in scope, under the other filters but not narrowed by the page, those that started on it); exit rates, entry rates and landing shares are null without page. With compare (or the compared bounds) each day also carries the day at the same place in the compared period, as previous_date and previous_*. A compared period that would start on a day the zone skipped (Pacific/Apia, 2011-12-30) starts the day after but ends where it would have, so each day pairs one day later and the last compared day reads nothing. Bots excluded unless include_bots=1. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "date_calculations",
      description: "The range and the period it is compared with",
      sql: `
        ${daysOnlySql}
        SELECT
            current_start,
            current_end,
            current_start - (dateDiff('day', current_start, current_end) + 1) AS previous_start,
${comparedWindowSql}
        FROM (
            SELECT
                ${startAtFirstDataSql},
                {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end
        )
      `,
    }),
    node({
      name: "engaged_sessions",
      description: "Sessions where the visitor did something besides view pages, around each period read and tagged with it. Automatic web vitals do not count.",
      sql: engagedSessionsSql("date"),
    }),
    node({
      name: "current_sessions",
      description: "One row per session that began inside the range, dated by its first page view",
      sql: periodSessionsSql("current", "date"),
    }),
    node({
      name: "previous_sessions",
      description: "One row per session that began inside the compared period, dated by its first page view",
      sql: periodSessionsSql("previous", "date"),
    }),
    node({
      name: "per_day",
      description: "Sessions, bounces and time per day of each period, each period read on its own so they may overlap",
      sql: `
        SELECT
            period,
            date,
            countIf(viewed_page = 1) AS session_count,
            count() AS scope_session_count,
            countIf(bounce_counted = 1) AS bounce_session_count,
            sumIf(is_bounce, bounce_counted = 1) AS bounces,
            sum(is_exit) AS exits,
            sumIf(duration_sec, viewed_page = 1) AS duration_total
        FROM (
            SELECT * FROM current_sessions
            {% if ${isComparingSql} %} UNION ALL SELECT * FROM previous_sessions {% end %}
        )
        GROUP BY period, date
      `,
    }),
    node({
      name: "days",
      description: "Every day of the range, so quiet days show no sessions and no rates, with the day it is compared with",
      sql: pairedDaysSql,
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            d.date AS date,
            c.session_count AS session_count,
            ${bounceRateSql("c")} AS bounce_rate_percent,
            ${exitRateSql("c")} AS exit_rate_percent,
            ${entryRateSql("c")} AS entry_rate_percent,
            ${landingShareSql("c")} AS landing_share_percent,
            ${avgSessionSql("c")} AS avg_session_sec,
            d.previous_date AS previous_date,
            ${whenComparingSql("p.session_count", "UInt64")} AS previous_session_count,
            ${whenComparingSql(bounceRateSql("p"), "Float64")} AS previous_bounce_rate_percent,
            ${whenComparingSql(exitRateSql("p"), "Float64")} AS previous_exit_rate_percent,
            ${whenComparingSql(entryRateSql("p"), "Float64")} AS previous_entry_rate_percent,
            ${whenComparingSql(landingShareSql("p"), "Float64")} AS previous_landing_share_percent,
            ${whenComparingSql(avgSessionSql("p"), "Float64")} AS previous_avg_session_sec
        FROM days d
        LEFT JOIN (SELECT * FROM per_day WHERE period = 'current') c ON d.date = c.date
        {% if ${isComparingSql} %}
        LEFT JOIN (SELECT * FROM per_day WHERE period = 'previous') p ON d.previous_date = p.date
        {% end %}
        ORDER BY date
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Filter by domain"),
    date_from: p.string().optional().describe("First day, inclusive, read in tz"),
    date_to: p.string().optional().describe("Last day, inclusive, read in tz"),
    ...crossFilterParams,
    ...sessionFilterParams,
    ...tzParam,
    ...compareWindowParams,
  },
  output: {
    date: t.date(),
    session_count: t.uint64(),
    bounce_rate_percent: t.float64().nullable(),
    exit_rate_percent: t.float64().nullable(),
    entry_rate_percent: t.float64().nullable(),
    landing_share_percent: t.float64().nullable(),
    avg_session_sec: t.float64().nullable(),
    previous_date: t.date().nullable(),
    previous_session_count: t.uint64().nullable(),
    previous_bounce_rate_percent: t.float64().nullable(),
    previous_exit_rate_percent: t.float64().nullable(),
    previous_entry_rate_percent: t.float64().nullable(),
    previous_landing_share_percent: t.float64().nullable(),
    previous_avg_session_sec: t.float64().nullable(),
  },
});

export type DailyEngagementSeriesParams = InferParams<typeof dailyEngagementSeries>;
export type DailyEngagementSeriesOutput = InferOutputRow<typeof dailyEngagementSeries>;

const ENGAGEMENT_COLUMNS: readonly SlotColumn[] = [
  { name: "session_count", type: "UInt64", sql: (perSlot) => `${perSlot}.session_count` },
  { name: "bounce_rate_percent", type: "Float64", sql: bounceRateSql },
  { name: "exit_rate_percent", type: "Float64", sql: exitRateSql },
  { name: "entry_rate_percent", type: "Float64", sql: entryRateSql },
  { name: "landing_share_percent", type: "Float64", sql: landingShareSql },
  { name: "avg_session_sec", type: "Float64", sql: avgSessionSql },
];

/**
 * Hourly engagement series - bounce rate and average session length per bucket of hours, over the same windows,
 * buckets and labels as hourly_series, from the raw hits and events. A session belongs to the bucket of its first
 * page view and counts once; one that began before the window is left out rather than counted by its tail. A
 * comparing request reads the compared window the same way on its own. Bots are left out unless include_bots=1.
 */
export const hourlyEngagementSeries = defineEndpoint("hourly_engagement_series", {
  description:
    `Bounce rate (percent) and average session seconds per bucket of hours, over the same windows, buckets and labels as hourly_series (whole hours from local midnight, even across a half-hour clock change), from the raw hits, with each session in the bucket of its first page view. With page: the sessions that viewed that page, its bounce rate (of the sessions that started on it), its exit rate (of the sessions that viewed it, those that ended on it), its entry rate (of the sessions that viewed it, those that started on it) and its landing share (of every session in scope, under the other filters but not narrowed by the page, those that started on it); exit rates, entry rates and landing shares are null without page. With compare (or the compared bounds) each bucket also carries the same slot of the compared period, as previous_*. Compared days that would start on a day the zone skipped (Pacific/Apia, 2011-12-30) start the day after but end where they would have, so each hour pairs one day later and the last compared day reads nothing. Bots excluded unless include_bots=1. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "date_calculations",
      description: "The window and bucket size, refused when the bucket is not 1 to 24 hours or the window holds more than 744 buckets",
      sql: hourWindowSql,
    }),
    node({
      name: "hour_steps",
      description: "Every hour of the window with the slot it belongs to",
      sql: hourStepsSql,
    }),
    node({
      name: "hour_slots",
      description: "Every slot with its start and its local label",
      sql: hourSlotsSql,
    }),
    node({
      name: "checked_slots",
      description: "Refuses a window that would show more than 744 slots, counting both periods",
      sql: checkedSlotsSql,
    }),
    node({
      name: "engaged_sessions",
      description: "Sessions where the visitor did something besides view pages, around each period read and tagged with it. Automatic web vitals do not count.",
      sql: engagedSessionsSql("k"),
    }),
    node({
      name: "current_sessions",
      description: "One row per session that began inside the window, in the hour of its first page view",
      sql: periodSessionsSql("current", "k"),
    }),
    node({
      name: "previous_sessions",
      description: "One row per session that began inside the compared window, in the hour of its first page view",
      sql: periodSessionsSql("previous", "k"),
    }),
    node({
      name: "per_slot",
      sql: `
        SELECT
            s.period AS period,
            s.day_offset AS day_offset,
            s.bucket AS bucket,
            s.occurrence AS occurrence,
            countIf(x.viewed_page = 1) AS session_count,
            count() AS scope_session_count,
            countIf(x.bounce_counted = 1) AS bounce_session_count,
            sumIf(x.is_bounce, x.bounce_counted = 1) AS bounces,
            sum(x.is_exit) AS exits,
            sumIf(x.duration_sec, x.viewed_page = 1) AS duration_total
        FROM hour_steps s
        INNER JOIN (
            SELECT * FROM current_sessions
            {% if ${isComparingSql} %} UNION ALL SELECT * FROM previous_sessions {% end %}
        ) x ON s.period = x.period AND s.k = x.k
        GROUP BY period, day_offset, bucket, occurrence
      `,
    }),
    node({
      name: "values",
      sql: pairedSlotsSql(ENGAGEMENT_COLUMNS),
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            hour,
            label,
            session_count,
            bounce_rate_percent,
            exit_rate_percent,
            entry_rate_percent,
            landing_share_percent,
            avg_session_sec,
            previous_hour,
            previous_label,
            previous_session_count,
            previous_bounce_rate_percent,
            previous_exit_rate_percent,
            previous_entry_rate_percent,
            previous_landing_share_percent,
            previous_avg_session_sec
        FROM values
        ${SLOT_ORDER_SQL}
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Filter by domain"),
    date_from: p.string().optional().describe("First day, inclusive, read in tz"),
    date_to: p.string().optional().describe("Last day, inclusive, read in tz"),
    from_at: p.string().optional().describe("First instant, inclusive, ISO 8601 such as 2026-11-10T05:00:00Z; replaces the days"),
    to_at: p.string().optional().describe("Last instant, exclusive, ISO 8601; the end of the current hour when missing"),
    as_of: windowParams.as_of,
    bucket_hours: p.int32().optional().describe("Hours per bucket, 1 to 24; from local midnight for days, from from_at for instants, so the last one may be shorter"),
    ...crossFilterParams,
    ...sessionFilterParams,
    ...tzParam,
    ...compareWindowParams,
  },
  output: {
    hour: t.dateTime().nullable(),
    label: t.string(),
    session_count: t.uint64().nullable(),
    bounce_rate_percent: t.float64().nullable(),
    exit_rate_percent: t.float64().nullable(),
    entry_rate_percent: t.float64().nullable(),
    landing_share_percent: t.float64().nullable(),
    avg_session_sec: t.float64().nullable(),
    previous_hour: t.dateTime().nullable(),
    previous_label: t.string().nullable(),
    previous_session_count: t.uint64().nullable(),
    previous_bounce_rate_percent: t.float64().nullable(),
    previous_exit_rate_percent: t.float64().nullable(),
    previous_entry_rate_percent: t.float64().nullable(),
    previous_landing_share_percent: t.float64().nullable(),
    previous_avg_session_sec: t.float64().nullable(),
  },
});

export type HourlyEngagementSeriesParams = InferParams<typeof hourlyEngagementSeries>;
export type HourlyEngagementSeriesOutput = InferOutputRow<typeof hourlyEngagementSeries>;

/**
 * Tenants - every tenant with its domain count and total hits. Events that
 * carry no tenant appear with an empty tenant_id.
 */
export const tenants = defineEndpoint("tenants", {
  description:
    "Returns every tenant with its domain count, total hits and last seen. Events without a tenant appear with an empty tenant_id",
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "endpoint",
      description: "Aggregate tenant_domains_mv by tenant",
      sql: `
        SELECT
            tenant_id,
            uniqExact(domain) AS domains,
            countMerge(total_hits) AS total_hits,
            max(last_seen) AS last_seen
        FROM tenant_domains_mv
        GROUP BY tenant_id
        ORDER BY total_hits DESC, tenant_id ASC
      `,
    }),
  ],
  params: {},
  output: {
    tenant_id: t.string(),
    domains: t.uint64(),
    total_hits: t.uint64(),
    last_seen: t.dateTime(),
  },
});

export type TenantsOutput = InferOutputRow<typeof tenants>;

/**
 * Domains - list the domains of one tenant
 */
export const domains = defineEndpoint("domains", {
  description:
    "Returns the domains of one tenant with first/last seen and total hits. tenant_id is required; an empty tenant_id means events that carry no tenant",
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "endpoint",
      description: "Get domains for a specific tenant",
      sql: `
        SELECT
            domain,
            minSimpleState(first_seen) AS first_seen,
            maxSimpleState(last_seen) AS last_seen,
            countMerge(total_hits) AS total_hits
        FROM tenant_domains_mv
        WHERE 1${tenantScopeSql}
        GROUP BY domain
        ORDER BY total_hits DESC, domain ASC
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
  },
  output: {
    domain: t.string(),
    first_seen: t.dateTime(),
    last_seen: t.dateTime(),
    total_hits: t.uint64(),
  },
});

export type DomainsParams = InferParams<typeof domains>;
export type DomainsOutput = InferOutputRow<typeof domains>;

/**
 * Actions - get distinct actions for a tenant
 */
export const actions = defineEndpoint("actions", {
  description:
    "Get distinct action types with sample payload for each tenant/domain",
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "endpoint",
      description: "Get distinct actions for a specific tenant",
      sql: `
        SELECT
            domain,
            action,
            anySimpleState(last_payload) AS last_payload,
            maxSimpleState(last_seen) AS last_seen,
            countMerge(total_occurrences) AS total_occurrences
        FROM tenant_actions_mv
        WHERE 1${tenantScopeSql}
        {% if defined(action_filter) %}
            AND positionCaseInsensitive(action, {{String(action_filter, description="Text the action name must contain", example="click")}}) > 0
        {% end %}
        GROUP BY domain, action
        ORDER BY last_seen DESC, domain ASC, action ASC
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
    action_filter: p.string().optional().describe("Text the action name must contain"),
  },
  output: {
    domain: t.string(),
    action: t.string(),
    last_payload: t.string(),
    last_seen: t.dateTime(),
    total_occurrences: t.uint64(),
  },
});

/**
 * Rejected events - what the landing refused for a tenant, to diagnose skewed
 * clocks and bad senders
 */
export const rejectedEvents = defineEndpoint("rejected_events", {
  description:
    "Count the events the landing refused for a tenant, by day, site and reason, with the largest clock skew",
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "endpoint",
      description: "Group refused events for a specific tenant",
      sql: `
        SELECT
            toDate(reception_timestamp) AS date,
            domain,
            reason,
            count() AS events,
            toUInt64(max(abs(dateDiff('second', timestamp, toDateTime(reception_timestamp))))) AS max_skew_seconds
        FROM analytics_events_rejected
        WHERE 1${tenantScopeSql}
        GROUP BY date, domain, reason
        ORDER BY date DESC, domain ASC, reason ASC
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
  },
  output: {
    date: t.date(),
    domain: t.string(),
    reason: t.string(),
    events: t.uint64(),
    max_skew_seconds: t.uint64(),
  },
});

export type RejectedEventsParams = InferParams<typeof rejectedEvents>;
export type RejectedEventsOutput = InferOutputRow<typeof rejectedEvents>;

export type ActionsParams = InferParams<typeof actions>;
export type ActionsOutput = InferOutputRow<typeof actions>;

/**
 * Trend - realtime sessions trend for last 30 minutes
 */
export const trend = defineEndpoint("trend", {
  description:
    `Sessions per minute over the last 30 minutes. With page, the sessions that viewed it in those minutes. ${ACQUISITION_NOTE}. Bots excluded unless include_bots=1`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "timeseries",
      description: "Generate timeseries for last 30 minutes",
      sql: `
        with (now() - interval 30 minute) as start
        select addMinutes(toStartOfMinute(start), number) as t
        from (select arrayJoin(range(1, 31)) as number)
      `,
    }),
    node({
      name: "hits",
      description: "Get last 30 minutes metrics grouped by minute",
      sql: `
        select toStartOfMinute(timestamp) as t, uniqCombined64(session_id) as sessions
        from analytics_hits
        where ${LAST_THIRTY_MINUTES}${recentHitsFilterSql(LAST_THIRTY_MINUTES)}
        group by toStartOfMinute(timestamp)
        order by toStartOfMinute(timestamp)
      `,
    }),
    node({
      name: "endpoint",
      description: "Join and generate timeseries with metrics",
      sql: `
        select a.t, b.sessions from timeseries a left join hits b on a.t = b.t order by a.t
      `,
    }),
  ],
  params: realtimeParams,
  output: {
    t: t.dateTime(),
    sessions: t.uint64().nullable(),
  },
});

export type TrendParams = InferParams<typeof trend>;
export type TrendOutput = InferOutputRow<typeof trend>;

// ============================================================================
// Top-N Endpoints
// ============================================================================

/**
 * Final node for ranked lists: each row's bar as a percentage of the largest row, so the UI sizes
 * bars without arithmetic.
 */
const barPercentNode = () =>
  node({
    name: "endpoint",
    description: "Adds each row's bar size as a percentage of the busiest row",
    sql: `
        SELECT
            *,
            round(if(max(sessions) OVER () = 0, 0, sessions * 100.0 / max(sessions) OVER ()), 2) AS bar_percent
        FROM ranked
        ORDER BY sessions DESC
      `,
  });

const rankedBarPercentNode = (label: string, { ties = "unordered" }: { readonly ties?: "unordered" | "by_label" } = {}) =>
  node({
    name: "endpoint",
    description: "Sizes both periods' bars on one scale, the busiest row of either period being 100, whichever page of the list is asked for",
    sql: `
        {% if defined(include_previous_period) and include_previous_period == 'true' %}
        SELECT
            * EXCEPT (scale),
            round(if(scale = 0, 0, sessions * 100.0 / scale), 2) AS bar_percent,
            round(if(scale = 0, 0, previous_sessions * 100.0 / scale), 2) AS previous_bar_percent
        FROM ranked
        ORDER BY sessions DESC, previous_sessions DESC, ${label} ASC
        {% else %}
        SELECT
            * EXCEPT (scale),
            round(if(scale = 0, 0, sessions * 100.0 / scale), 2) AS bar_percent
        FROM ranked
        ORDER BY sessions DESC${ties === "by_label" ? `, ${label} ASC` : ""}
        {% end %}
      `,
  });

/**
 * Rows of one label from both periods: the union of `current_period_data` and `previous_period_data`,
 * each row marked new or gone, ordered busiest first. Without a comparison, only the current period.
 */
const rankedSql = (label: string, limit: string): string => `
        {% if defined(include_previous_period) and include_previous_period == 'true' %}
        SELECT
            ${label},
            sessions,
            hits,
            previous_sessions,
            previous_hits,
            toInt64(sessions) - toInt64(previous_sessions) as sessions_change,
            multiIf(previous_sessions = 0 AND sessions > 0, 'new', sessions = 0 AND previous_sessions > 0, 'gone', '') as status,
            CASE
                WHEN previous_sessions = 0 AND sessions > 0 THEN 100.0
                WHEN previous_sessions = 0 THEN 0.0
                ELSE round(((sessions - previous_sessions) * 100.0) / previous_sessions, 2)
            END as sessions_growth_percentage,
            CASE
                WHEN previous_hits = 0 AND hits > 0 THEN 100.0
                WHEN previous_hits = 0 THEN 0.0
                ELSE round(((hits - previous_hits) * 100.0) / previous_hits, 2)
            END as hits_growth_percentage,
            greatest(max(sessions) OVER (), max(previous_sessions) OVER ()) AS scale
        FROM (
            SELECT
                ${label},
                sum(sessions) as sessions,
                sum(hits) as hits,
                sum(previous_sessions) as previous_sessions,
                sum(previous_hits) as previous_hits
            FROM (
                SELECT ${label}, current_sessions as sessions, current_hits as hits, 0 as previous_sessions, 0 as previous_hits
                FROM current_period_data
                UNION ALL
                SELECT ${label}, 0 as sessions, 0 as hits, previous_sessions, previous_hits
                FROM previous_period_data
            )
            GROUP BY ${label}
        )
        ORDER BY sessions DESC, previous_sessions DESC, ${label} ASC
        ${limit}
        {% else %}
        SELECT
            ${label},
            current_sessions as sessions,
            current_hits as hits,
            max(current_sessions) OVER () AS scale
        FROM current_period_data
        ORDER BY current_sessions DESC
        ${limit}
        {% end %}
      `;

type RankedSpec<L extends string> = {
  readonly name: string;
  readonly description: string;
  readonly label: L;
  readonly labelSql: string;
  readonly source: string;
  readonly sessionsSql: string;
  /** The hits the materialized source keeps, as a condition on the raw hits; every hit when missing. */
  readonly hitsKept?: string;
};

const VALUE_SEARCH_DESCRIPTION = "Keep only rows whose label contains this text, ignoring case";

const labelSearchSql = (label: string): string => `
        {% if defined(search) %}
        HAVING positionCaseInsensitive(${label}, ${searchTextSql(VALUE_SEARCH_DESCRIPTION)}) > 0
        {% end %}`;

/**
 * One period's rows of a ranked label. The materialized source has no session ids, so a session filter reads the
 * raw hits instead, kept and counted as the source keeps and counts them.
 */
const periodDataSql = (
  { label, labelSql, source, sessionsSql, hitsKept }: RankedSpec<string>,
  period: "current" | "previous",
): string => `
        {% if ${hasSessionFilterSql} %}
        SELECT
            ${labelSql},
            uniq(session_id) as ${period}_sessions,
            count() as ${period}_hits
        FROM analytics_hits
        WHERE ${withinPeriodSql("timestamp", period)}${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}${hitsKept === undefined ? "" : `
            AND ${hitsKept}`}${crossFilters}${sessionFilterSql(withinPeriodSql("timestamp", period))}
        GROUP BY ${label}${labelSearchSql(label)}
        {% else %}
        SELECT
            ${labelSql},
            ${sessionsSql} as ${period}_sessions,
            countMerge(hits) as ${period}_hits
        FROM ${source}
        WHERE bucket >= (SELECT ${period}_start_at FROM date_calculations)
            AND bucket < (SELECT ${period}_end_at FROM date_calculations)${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}${crossFilters}
        GROUP BY ${label}${labelSearchSql(label)}
        {% end %}`;

/**
 * A ranked breakdown - rows of one label ordered by most sessions, with an optional previous period.
 */
const rankedEndpoint = <L extends string>(spec: RankedSpec<L>) =>
  defineEndpoint(spec.name, {
    description: `${spec.description}. With page, only the sessions that viewed that page. ${ACQUISITION_NOTE}`,
    tokens: [{ token: dashboardToken, scope: "READ" }],
    nodes: [
      node({
        name: "date_calculations",
        description: "Calculate current and previous period date ranges",
        sql: `
        WITH
            {% if defined(date_from) and defined(date_to) %}
                toDate({{ String(date_from) }}) as current_start,
                toDate({{ String(date_to) }}) as current_end,
            {% else %}
                toDate(timestampAdd(today(), interval -7 day)) as current_start,
                toDate(today()) as current_end,
            {% end %}
            dateDiff('day', current_start, current_end) + 1 as period_days,
            timestampAdd(current_start, interval -period_days day) as previous_start,
            timestampAdd(current_end, interval -period_days day) as previous_end
        SELECT
            current_start,
            current_end,
            previous_start,
            previous_end,
            period_days,
${comparedWindowSql}
      `,
      }),
      node({
        name: "current_period_data",
        description: `Get ${spec.label} metrics for current period`,
        sql: `${periodDataSql(spec, "current")}
      `,
      }),
      node({
        name: "previous_period_data",
        description: `Get ${spec.label} metrics for previous period`,
        sql: `
        {% if defined(include_previous_period) and include_previous_period == 'true' %}${periodDataSql(spec, "previous")}
        {% else %}
        SELECT '' as ${spec.label}, 0 as previous_sessions, 0 as previous_hits WHERE 1=0
        {% end %}
      `,
      }),
      node({
        name: "ranked",
        description: "Union both periods by label, mark new and gone rows",
        sql: rankedSql(spec.label, pageLimitSql(50)),
      }),
      rankedBarPercentNode(spec.label),
    ],
    params: {
      date_from: p.string().optional().describe("Start date"),
      date_to: p.string().optional().describe("End date"),
      tenant_id: tenantParam,
      domain: p.string().optional().describe("Filter by domain"),
      ...crossFilterParams,
      ...sessionFilterParams,
      include_previous_period: p.string().optional().describe("Include previous period"),
      search: p.string().optional().describe(VALUE_SEARCH_DESCRIPTION),
      skip: p.int32().optional(0).describe("Skip for pagination"),
      limit: p.int32().optional(50).describe("Limit for pagination"),
      ...tzParam,
      ...windowParams,
      ...compareWindowParams,
    },
    output: {
      ...({ [spec.label]: t.string() } as Record<L, ReturnType<typeof t.string>>),
      sessions: t.uint64(),
      hits: t.uint64(),
      bar_percent: t.float64(),
    },
  });

const PAGE_PATH_SQL = `${pagePathSql("pathname")} as pathname`;

export const topBrowsers = rankedEndpoint({
  name: "top_browsers",
  description: "Top browsers ordered by most sessions with optional previous period comparison",
  label: "browser",
  labelSql: "browser",
  source: "analytics_sessions_mv",
  sessionsSql: "uniq(session_id)",
});

export type TopBrowsersParams = InferParams<typeof topBrowsers>;
export type TopBrowsersOutput = InferOutputRow<typeof topBrowsers>;

export const topDevices = rankedEndpoint({
  name: "top_devices",
  description: "Top device types ordered by most sessions with optional previous period comparison",
  label: "device",
  labelSql: "device",
  source: "analytics_sessions_mv",
  sessionsSql: "uniq(session_id)",
});

export type TopDevicesParams = InferParams<typeof topDevices>;
export type TopDevicesOutput = InferOutputRow<typeof topDevices>;

export const topLocations = rankedEndpoint({
  name: "top_locations",
  description: "Top visiting countries ordered by most sessions with optional previous period comparison",
  label: "location",
  labelSql: "location",
  source: "analytics_pages_mv",
  sessionsSql: "uniqMerge(visits)",
});

export type TopLocationsParams = InferParams<typeof topLocations>;
export type TopLocationsOutput = InferOutputRow<typeof topLocations>;

export const topPages = rankedEndpoint({
  name: "top_pages",
  description: "Most visited pages with optional previous period comparison",
  label: "pathname",
  labelSql: PAGE_PATH_SQL,
  source: "analytics_pages_mv",
  sessionsSql: "uniqMerge(visits)",
});

export type TopPagesParams = InferParams<typeof topPages>;
export type TopPagesOutput = InferOutputRow<typeof topPages>;

export const topSources = rankedEndpoint({
  name: "top_sources",
  description: "Top traffic sources ordered by most sessions with optional previous period comparison",
  label: "referrer",
  labelSql: `${sourceSql} as referrer`,
  source: "analytics_sources_mv",
  sessionsSql: "uniqMerge(visits)",
  hitsKept: sourceKeptSql,
});

export type TopSourcesParams = InferParams<typeof topSources>;
export type TopSourcesOutput = InferOutputRow<typeof topSources>;

const channelDateNode = (window = currentWindowSql) =>
  node({
    name: "date_calculations",
    sql: `
        WITH
            {% if defined(date_from) and defined(date_to) %}
                toDate({{ String(date_from) }}) as current_start,
                toDate({{ String(date_to) }}) as current_end
            {% else %}
                toDate(timestampAdd(today(), interval -7 day)) as current_start,
                toDate(today()) as current_end
            {% end %},
            timestampAdd(current_start, interval -(dateDiff('day', current_start, current_end) + 1) day) as previous_start
        SELECT
            current_start,
            current_end,
${window}
      `,
  });

const pathKey = (expression: string): string => {
  const decoded = `decodeURLComponent(${expression})`;
  return `if(trimRight(${decoded}, '/') = '', '/', trimRight(${decoded}, '/'))`;
};

const channelVisitsNode = (
  extraColumns = "",
  period: "current" | "previous" = "current",
  name?: string,
  filters = "",
  honoursDeviceFilter = filters !== "",
) =>
  node({
    name: name ?? (period === "current" ? "sessions" : "prior_sessions"),
    description: "First page view of each session, with its UTMs and referrer",
    sql: sessionVisitsSql({ window: withinPeriodSql("timestamp", period), honoursDeviceFilter, extraColumns, filters }),
  });

const channelVisitorCampaignsNode = (period: "current" | "previous" = "current", extraColumns = "") =>
  node({
    name: period === "current" ? "visitor_campaigns" : "prior_visitor_campaigns",
    description: "The first campaign each anonymous visitor arrived with. Daily ids only: stored ids already carry their campaign in the browser.",
    sql: visitorCampaignsSql({ window: withinPeriodSql("timestamp", period), extraColumns }),
  });

const channelFirstTouchNode = (extraColumns = "", period: "current" | "previous" = "current") =>
  node({
    name: period === "current" ? "first_touch" : "prior_first_touch",
    description: "Each session with its campaign: its own, or the one its anonymous visitor arrived with earlier",
    sql: firstTouchSql({
      sessions: period === "current" ? "sessions" : "prior_sessions",
      visitorCampaigns: period === "current" ? "visitor_campaigns" : "prior_visitor_campaigns",
      extraColumns,
    }),
  });

const channelPeriodDataSql = (source: string, period: "current" | "previous"): string => `
        SELECT
            ${channelSql} as channel,
            count() as ${period}_sessions,
            sum(hits) as ${period}_hits
        FROM ${source}
        GROUP BY channel${labelSearchSql("channel")}`;

const channelParams = {
  date_from: p.string().optional().describe("Start date"),
  date_to: p.string().optional().describe("End date"),
  tenant_id: tenantParam,
  domain: p.string().optional().describe("Filter by domain"),
  include_bots: p.int32().optional(0).describe("1 to count bot traffic as well"),
  ...sessionFilterParams,
  ...tzParam,
  ...windowParams,
};

/** The sessions a request narrows to, among those with a hit in one period. */
const periodSessionFilterSql = (period: "current" | "previous"): string =>
  sessionFilterSql(withinPeriodSql("timestamp", period));

/**
 * Channels - sessions grouped by the channel of each session's first page view
 */
export const channels = defineEndpoint("channels", {
  description:
    `Sessions and hits grouped by acquisition channel (Paid, Email, Organic Search, Social, Referral, Direct), taken from the first page view of each visit, with an optional comparison period. With page, only the sessions that viewed that page. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    channelDateNode(comparedWindowSql),
    channelVisitsNode("", "current", undefined, `${crossFilters}${periodSessionFilterSql("current")}`, true),
    channelVisitorCampaignsNode(),
    channelFirstTouchNode(),
    channelVisitsNode("", "previous", undefined, `${crossFilters}${periodSessionFilterSql("previous")}`, true),
    channelVisitorCampaignsNode("previous"),
    channelFirstTouchNode("", "previous"),
    node({
      name: "current_period_data",
      sql: channelPeriodDataSql("first_touch", "current"),
    }),
    node({
      name: "previous_period_data",
      sql: `
        {% if defined(include_previous_period) and include_previous_period == 'true' %}${channelPeriodDataSql("prior_first_touch", "previous")}
        {% else %}
        SELECT '' as channel, 0 as previous_sessions, 0 as previous_hits WHERE 1=0
        {% end %}
      `,
    }),
    node({
      name: "ranked",
      sql: rankedSql("channel", pageLimitSql(50)),
    }),
    rankedBarPercentNode("channel"),
  ],
  params: {
    ...channelParams,
    ...crossFilterParams,
    include_previous_period: p.string().optional().describe("Include previous period"),
    ...compareWindowParams,
    search: p.string().optional().describe(VALUE_SEARCH_DESCRIPTION),
    skip: p.int32().optional(0).describe("Skip for pagination"),
    limit: p.int32().optional(50).describe("Limit for pagination"),
  },
  output: {
    channel: t.string(),
    sessions: t.uint64(),
    hits: t.uint64(),
    bar_percent: t.float64(),
  },
});

export type ChannelsParams = InferParams<typeof channels>;
export type ChannelsOutput = InferOutputRow<typeof channels>;

const CAMPAIGN_DIMENSIONS = [
  ["source", "utm_source"],
  ["medium", "utm_medium"],
  ["campaign", "utm_campaign"],
  ["term", "utm_term"],
  ["content", "utm_content"],
] as const;

const INHERITED_CAMPAIGN_UTMS = CAMPAIGN_DIMENSIONS.filter(([name]) => name !== "medium").map(([, column]) => column);

const campaignSessionUtmColumns = sessionUtmColumnsSql(INHERITED_CAMPAIGN_UTMS);

const campaignVisitorColumns = visitorUtmColumnsSql(INHERITED_CAMPAIGN_UTMS);

const campaignFirstTouchColumns = firstTouchUtmColumnsSql(INHERITED_CAMPAIGN_UTMS);

const campaignRequestedSql = "split_to_array(String(dimensions, 'source,medium'))";

const campaignAnyKnownSql = CAMPAIGN_DIMENSIONS.map(
  ([name]) => `'${name}' in ${campaignRequestedSql} or ' ${name}' in ${campaignRequestedSql}`,
).join(" or ");

const campaignChosenSql = (name: string): string =>
  `'${name}' in ${campaignRequestedSql} or ' ${name}' in ${campaignRequestedSql}${
    name === "source" || name === "medium" ? ` or not (${campaignAnyKnownSql})` : ""
  }`;

const campaignChosen = (name: string, column: string): string =>
  `{% if ${campaignChosenSql(name)} %}if(${column} = '', '(none)', ${column}){% else %}''{% end %}`;

const campaignLabelSql = `arrayStringConcat(arrayFilter(part -> part != '', [${CAMPAIGN_DIMENSIONS.map(
  ([name, column]) => `{% if ${campaignChosenSql(name)} %}if(${column} = '', '(none)', ${column}){% else %}''{% end %}`,
).join(", ")}]), ' / ')`;

const CAMPAIGN_LABEL = `utm, ${CAMPAIGN_DIMENSIONS.map(([name]) => name).join(", ")}`;

const campaignPeriodDataSql = (source: string, period: "current" | "previous"): string => `
        SELECT
            ${campaignLabelSql} as utm,
            ${CAMPAIGN_DIMENSIONS.map(([name, column]) => `${campaignChosen(name, column)} as ${name}`).join(",\n            ")},
            count() as ${period}_sessions,
            sum(hits) as ${period}_hits
        FROM ${source}
        GROUP BY ${CAMPAIGN_LABEL}
        {% if defined(search) %}
        HAVING positionCaseInsensitive(utm, ${searchTextSql("Keep only rows whose label contains this text, ignoring case")}) > 0
        {% end %}`;

/**
 * Campaigns - sessions grouped by the UTM parameters of each session's first page view
 */
export const campaigns = defineEndpoint("campaigns", {
  description:
    `Sessions and hits grouped by any combination of utm_source, utm_medium, utm_campaign, utm_term and utm_content (lower-cased, empty shown as (none)), taken from the first page view of each visit. With page, only the sessions that viewed that page. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    channelDateNode(comparedWindowSql),
    channelVisitsNode(campaignSessionUtmColumns, "current", "sessions", `${crossFilters}${periodSessionFilterSql("current")}`, true),
    channelVisitorCampaignsNode("current", campaignVisitorColumns),
    channelFirstTouchNode(campaignFirstTouchColumns),
    channelVisitsNode(campaignSessionUtmColumns, "previous", "prior_sessions", `${crossFilters}${periodSessionFilterSql("previous")}`, true),
    channelVisitorCampaignsNode("previous", campaignVisitorColumns),
    channelFirstTouchNode(campaignFirstTouchColumns, "previous"),
    node({
      name: "current_period_data",
      sql: campaignPeriodDataSql("first_touch", "current"),
    }),
    node({
      name: "previous_period_data",
      sql: `
        {% if defined(include_previous_period) and include_previous_period == 'true' %}${campaignPeriodDataSql("prior_first_touch", "previous")}
        {% else %}
        SELECT ${CAMPAIGN_DIMENSIONS.map(([name]) => `'' as ${name}`).join(", ")}, '' as utm, 0 as previous_sessions, 0 as previous_hits WHERE 1=0
        {% end %}
      `,
    }),
    node({
      name: "ranked",
      sql: rankedSql(CAMPAIGN_LABEL, pageLimitSql(50)),
    }),
    rankedBarPercentNode(CAMPAIGN_LABEL),
  ],
  params: {
    ...channelParams,
    ...crossFilterParams,
    include_previous_period: p.string().optional().describe("Include previous period"),
    ...compareWindowParams,
    search: p.string().optional().describe("Keep only rows whose label contains this text, ignoring case"),
    dimensions: p
      .string()
      .optional()
      .describe("Comma-separated UTM dimensions to break down by: source, medium, campaign, term, content (default source,medium)"),
    skip: p.int32().optional(0).describe("Skip for pagination"),
    limit: p.int32().optional(50).describe("Limit for pagination"),
  },
  output: {
    utm: t.string(),
    source: t.string(),
    medium: t.string(),
    campaign: t.string(),
    term: t.string(),
    content: t.string(),
    sessions: t.uint64(),
    hits: t.uint64(),
    bar_percent: t.float64(),
  },
});

export type CampaignsParams = InferParams<typeof campaigns>;
export type CampaignsOutput = InferOutputRow<typeof campaigns>;

export const GOAL_EVENT_MATCH_MAX_LENGTH = 1000;
export const GOAL_EVENT_MATCH_MAX_CONDITIONS = 5;
export const GOAL_EVENT_MATCH_MAX_VALUES = 10;
export const GOAL_EVENT_MATCH_MAX_VALUE_LENGTH = 100;

const GOAL_PATH_RAW = textParamSql({ name: "goal_path", description: "Path of the goal page, e.g. /book/confirmed" });

const goalEventMatchParamSql = `{{ String(goal_event_match, description="JSON list of event-name conditions, each {op, values, not, ignore_case}; one event must satisfy every condition") }}`;

const matchOp = "JSONExtractString(condition, 'op')";
const matchSubject = "if(JSONExtractBool(condition, 'ignore_case'), lower(action), action)";
const matchValue = "if(JSONExtractBool(condition, 'ignore_case'), lower(raw_value), raw_value)";
const likeEscaped = `replaceAll(replaceAll(replaceAll(${matchValue}, char(92), concat(char(92), char(92))), '%', concat(char(92), '%')), '_', concat(char(92), '_'))`;
const globAsLike = `replaceAll(replaceAll(${likeEscaped}, '*', '%'), '?', '_')`;

const eventConditionsSql = (conditionList: string): string => `arrayAll(
                    condition -> xor(
                        JSONExtractBool(condition, 'not'),
                        arrayExists(
                            raw_value -> multiIf(
                                ${matchOp} = 'equals', ${matchSubject} = ${matchValue},
                                ${matchOp} = 'starts_with', startsWith(${matchSubject}, ${matchValue}),
                                ${matchOp} = 'ends_with', endsWith(${matchSubject}, ${matchValue}),
                                ${matchOp} = 'contains', position(${matchSubject}, ${matchValue}) > 0,
                                ${matchOp} = 'glob', like(${matchSubject}, ${globAsLike}),
                                0
                            ),
                            JSONExtract(condition, 'values', 'Array(String)')
                        )
                    ),
                    ${conditionList}
                )`;

const goalEventConditionsSql = eventConditionsSql(`JSONExtractArrayRaw(${goalEventMatchParamSql})`);

const goalEventMatchSql = `{% if defined(goal_event_match) %}(action NOT IN ('page_hit', 'web_vital') AND ${goalEventConditionsSql}){% else %}action = {{ String(goal_event, description="Name of the goal event, e.g. signup_completed") }}{% end %}`;

const eventConditionsStructureSql = (conditionList: string): string => `length(${conditionList}) BETWEEN 1 AND ${GOAL_EVENT_MATCH_MAX_CONDITIONS}
                    AND arrayAll(
                        condition -> JSONType(condition) = 'Object'
                            AND JSONExtractString(condition, 'op') IN ('equals', 'starts_with', 'ends_with', 'contains', 'glob')
                            AND arraySort(JSONExtractKeys(condition)) = ['ignore_case', 'not', 'op', 'values']
                            AND JSONType(condition, 'not') = 'Bool'
                            AND JSONType(condition, 'ignore_case') = 'Bool'
                            AND JSONType(condition, 'values') = 'Array'
                            AND length(JSONExtractArrayRaw(condition, 'values')) BETWEEN 1 AND ${GOAL_EVENT_MATCH_MAX_VALUES}
                            AND arrayAll(raw_item -> JSONType(raw_item) = 'String', JSONExtractArrayRaw(condition, 'values'))
                            AND arrayAll(
                                raw_value -> length(raw_value) BETWEEN 1 AND ${GOAL_EVENT_MATCH_MAX_VALUE_LENGTH},
                                JSONExtract(condition, 'values', 'Array(String)')
                            ),
                        ${conditionList}
                    )`;

const goalMatchStructureSql = `(SELECT throwIf(
                NOT (
                    isValidJSON(${goalEventMatchParamSql})
                    AND JSONType(${goalEventMatchParamSql}) = 'Array'
                    AND ${eventConditionsStructureSql(`JSONExtractArrayRaw(${goalEventMatchParamSql})`)}
                ),
                'goal_event_match must be a list of 1 to ${GOAL_EVENT_MATCH_MAX_CONDITIONS} conditions, each with op, 1 to ${GOAL_EVENT_MATCH_MAX_VALUES} values of 1 to ${GOAL_EVENT_MATCH_MAX_VALUE_LENGTH} characters, not and ignore_case'
            ))`;

const goalStandaloneGuardSql = `{% if defined(goal_event_match) %}WHERE ${goalMatchStructureSql} = 0{% end %}`;

const goalChoiceSql = `
            {% if defined(goal_path) + defined(goal_event) + defined(goal_event_match) != 1 %}
            {{ custom_error({'error': 'Give exactly one of goal_path, goal_event or goal_event_match'}) }}
            {% end %}
            {% if defined(goal_event_match) and len(goal_event_match) > ${GOAL_EVENT_MATCH_MAX_LENGTH} %}
            {{ custom_error({'error': 'goal_event_match must be at most ${GOAL_EVENT_MATCH_MAX_LENGTH} characters'}) }}
            {% end %}`;

const goalValidationSql = `${goalChoiceSql}
            {% if String(goal_denominator, 'session') not in ['session', 'visitor', 'page_view', 'none'] %}
            {{ custom_error({'error': 'goal_denominator must be one of session, visitor, page_view or none'}) }}
            {% end %}`;

const periodNode = (name: string, period: "current" | "previous"): string =>
  period === "current" ? name : `prior_${name}`;

const goalSessionReachedEventSql = (sessionKey: string, period: "current" | "previous" = "current") => `(tenant_id, ${sessionKey}) IN (
                SELECT tenant_id, session_id
                FROM analytics_events
                WHERE ${goalEventMatchSql}
                    AND timestamp >= (SELECT ${period}_start_at FROM date_calculations)
                    AND timestamp < (SELECT ${period}_end_at FROM date_calculations)${tenantScopeSql}
                    {% if defined(domain) %}
                    AND domain = ${domainParamSql()}
                    {% end %}
            )`;

const goalConvertedColumn = (period: "current" | "previous" = "current") => `,${period === "current" ? goalValidationSql : ""}
            {% if defined(goal_event) or defined(goal_event_match) %}
            max(${goalSessionReachedEventSql("session_id", period)}) as converted
            {% else %}
            max(${pathKey("pathname")} = ${pathKey(GOAL_PATH_RAW)}) as converted
            {% end %}`;

const goalEventOnlySessionsNode = (period: "current" | "previous" = "current") =>
  node({
    name: periodNode("event_only_sessions", period),
    description:
      "Sessions that sent events but no page view in range. They count in the session and visitor denominators and convert on an event goal; they never reach a goal page. Events without a session id belong to no session.",
    sql: `
        SELECT
            tenant_id,
            domain,
            assumeNotNull(session_id) as session_id,
            any(visitor_id) as visitor_id,
            any(id_mode) as id_mode,
            min(timestamp) as started_at,
            argMin(lower(utm_medium), timestamp) as utm_medium,
            argMin(domainWithoutWWW(referrer), timestamp) as referrer_domain,
            argMin(domainWithoutWWW(domain), timestamp) as site_domain,
            toUInt64(0) as hits,
            {% if defined(goal_event) or defined(goal_event_match) %}
            toUInt8(max(${goalSessionReachedEventSql("session_id", period)})) as converted
            {% else %}
            toUInt8(0) as converted
            {% end %}
        FROM (
            SELECT tenant_id, domain, session_id, visitor_id, id_mode, timestamp, utm_medium, referrer, location,
                ${deviceSql} as device,
                ${browserSql} as browser
            FROM analytics_events
            WHERE action NOT IN ('page_hit', 'web_vital')
                AND session_id IS NOT NULL
                AND session_id != ''
                AND timestamp >= (SELECT ${period}_start_at FROM date_calculations)
                AND timestamp < (SELECT ${period}_end_at FROM date_calculations)${tenantScopeSql}
                {% if defined(domain) %}
                AND domain = ${domainParamSql()}
                {% end %}
                {% if ${botGuardSql(true)} %}
                AND is_bot = 0
                {% end %}${crossFilters}${periodSessionFilterSql(period)}
        )
        WHERE (tenant_id, session_id) NOT IN (SELECT tenant_id, session_id FROM ${periodNode("every_page_view_session", period)})
        GROUP BY tenant_id, domain, session_id
      `,
  });

const goalSessionsNodes = (period: "current" | "previous" = "current") => [
  channelVisitsNode(goalConvertedColumn(period), period, periodNode("page_view_sessions", period), `${crossFilters}${periodSessionFilterSql(period)}`, true),
  channelVisitsNode("", period, periodNode("every_page_view_session", period), "", true),
  goalEventOnlySessionsNode(period),
  node({
    name: periodNode("sessions", period),
    description: "Every session in range: those with a page view, then those with events only",
    sql: `
        SELECT * FROM ${periodNode("page_view_sessions", period)}
        UNION ALL
        SELECT * FROM ${periodNode("event_only_sessions", period)}
      `,
  }),
];

const goalFirstTouchColumns = `,
            v.converted as converted,
            v.visitor_id as visitor_id,
            v.tenant_id as tenant_id,
            v.domain as domain`;

const byDenominator = (cases: { readonly session: string; readonly visitor: string; readonly page_view: string; readonly none: string }) =>
  `{% if String(goal_denominator, 'session') == 'visitor' %}${cases.visitor}{% elif String(goal_denominator, 'session') == 'page_view' %}${cases.page_view}{% elif String(goal_denominator, 'session') == 'none' %}${cases.none}{% else %}${cases.session}{% end %}`;

const visitorKeySql = "tenant_id, domain, if(visitor_id != '', visitor_id, concat('legacy:', session_id))";

const goalRateSql = (conversions: string, denominator: string): string =>
  `if(isNull(${denominator}), CAST(NULL AS Nullable(Float64)), toNullable(if(${denominator} = 0, 0, round(${conversions} * 100.0 / ${denominator}, 2))))`;

const goalMeasures = (prefix: "" | "previous_") => `
            count() as ${prefix}sessions,
            ${byDenominator({
              session: "toNullable(count())",
              visitor: `toNullable(uniqExact(${visitorKeySql}))`,
              page_view: "toNullable(sum(hits))",
              none: "CAST(NULL AS Nullable(UInt64))",
            })} as ${prefix}denominator,
            ${byDenominator({
              session: "sum(converted)",
              visitor: `uniqExactIf(${visitorKeySql}, converted = 1)`,
              page_view: "sumIf(converted, hits > 0)",
              none: "sum(converted)",
            })} as ${prefix}conversions,
            ${goalRateSql(`${prefix}conversions`, `${prefix}denominator`)} as ${prefix}conversion_rate_percent`;

const comparingPeriodSql = "defined(include_previous_period) and include_previous_period == 'true'";

const goalEmptyDenominatorSql = byDenominator({
  session: "toNullable(toUInt64(0))",
  visitor: "toNullable(toUInt64(0))",
  page_view: "toNullable(toUInt64(0))",
  none: "CAST(NULL AS Nullable(UInt64))",
});

const goalPeriodDataNodes = (grouped: boolean) => [
  node({
    name: "current_period_data",
    sql: `
        SELECT${grouped ? `
            ${channelSql} as channel,` : ""}${goalMeasures("")}
        FROM first_touch
        ${goalStandaloneGuardSql}${grouped ? `
        GROUP BY channel` : ""}
      `,
  }),
  node({
    name: "previous_period_data",
    sql: `
        {% if ${comparingPeriodSql} %}
        SELECT${grouped ? `
            ${channelSql} as channel,` : ""}${goalMeasures("previous_")}
        FROM prior_first_touch
        ${goalStandaloneGuardSql}${grouped ? `
        GROUP BY channel` : ""}
        {% else %}
        SELECT${grouped ? `
            '' as channel,` : ""}
            0 as previous_sessions,
            CAST(NULL AS Nullable(UInt64)) as previous_denominator,
            0 as previous_conversions
        WHERE 1 = 0
        {% end %}
      `,
  }),
];

const goalComparedColumns = `
            sessions,
            denominator,
            conversions,
            ${goalRateSql("conversions", "denominator")} as conversion_rate_percent,
            previous_sessions,
            previous_denominator,
            previous_conversions,
            ${goalRateSql("previous_conversions", "previous_denominator")} as previous_conversion_rate_percent,
            ${countChangeSql("sessions", "previous_sessions")} as sessions_change,
            ${growthPercentSql("sessions", "previous_sessions")} as sessions_growth_percent,
            ${countChangeSql("conversions", "previous_conversions")} as conversions_change,
            ${growthPercentSql("conversions", "previous_conversions")} as conversions_growth_percent,
            if(previous_sessions = 0 OR isNull(conversion_rate_percent) OR isNull(previous_conversion_rate_percent), CAST(NULL AS Nullable(Float64)), ${rateChangeSql("conversion_rate_percent", "previous_conversion_rate_percent")}) as conversion_rate_change`;

const goalComparedSql = (grouped: boolean) =>
  grouped
    ? `
        SELECT
            channel,${goalComparedColumns},
            multiIf(previous_sessions = 0 AND sessions > 0, 'new', sessions = 0 AND previous_sessions > 0, 'gone', '') as status
        FROM (
            SELECT
                channel,
                sum(sessions) as sessions,
                sum(denominator) as denominator,
                sum(conversions) as conversions,
                sum(previous_sessions) as previous_sessions,
                sum(previous_denominator) as previous_denominator,
                sum(previous_conversions) as previous_conversions
            FROM (
                SELECT channel, sessions, denominator, conversions, 0 as previous_sessions, ${goalEmptyDenominatorSql} as previous_denominator, 0 as previous_conversions
                FROM current_period_data
                UNION ALL
                SELECT channel, 0 as sessions, ${goalEmptyDenominatorSql} as denominator, 0 as conversions, previous_sessions, previous_denominator, previous_conversions
                FROM previous_period_data
            )
            GROUP BY channel
        )
        ORDER BY conversions DESC, sessions DESC, previous_conversions DESC, channel ASC`
    : `
        SELECT${goalComparedColumns}
        FROM (
            SELECT sessions, denominator, conversions, previous_sessions, previous_denominator, previous_conversions
            FROM current_period_data
            CROSS JOIN previous_period_data
        )`;

const goalTargetParams = {
  goal_path: p
    .string()
    .optional()
    .describe("Path of the goal page in readable form, e.g. /book/confirmed. A literal percent sign is not supported. Give this, goal_event or goal_event_match."),
  goal_event: p
    .string()
    .optional()
    .describe("Name of a goal event, e.g. signup_completed. Give this, goal_path or goal_event_match."),
  goal_event_match: p
    .string()
    .optional()
    .describe(
      `JSON list of 1 to ${GOAL_EVENT_MATCH_MAX_CONDITIONS} event-name conditions [{op, values, not, ignore_case}], op one of equals, starts_with, ends_with, contains, glob; at most ${GOAL_EVENT_MATCH_MAX_LENGTH} characters. One event must satisfy every condition. Give this, goal_path or goal_event.`,
    ),
};

const goalParams = {
  ...crossFilterParams,
  include_previous_period: p.string().optional().describe("Include previous period"),
  ...compareWindowParams,
  ...goalTargetParams,
  goal_denominator: p
    .string()
    .optional()
    .describe(
      "What the conversion rate divides by: session (default, every session in range including event-only ones), visitor, page_view, or none for the count alone with no rate.",
    ),
};

const goalOutput = {
  sessions: t.uint64(),
  denominator: t.uint64().nullable(),
  conversions: t.uint64(),
  conversion_rate_percent: t.float64().nullable(),
};

/**
 * Conversions - the sessions that reached a goal, grouped like channels, rated by the goal's denominator
 */
export const conversions = defineEndpoint("conversions", {
  description:
    `For one goal (a page, an event or event-name conditions): per acquisition channel, the sessions, the denominator chosen by goal_denominator (session by default, visitor, page_view, or none for no rate), the conversions and the conversion rate. The goal is a query parameter, so each site chooses its own. With page, only the sessions that viewed that page. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    channelDateNode(comparedWindowSql),
    ...goalSessionsNodes(),
    channelVisitorCampaignsNode(),
    channelFirstTouchNode(goalFirstTouchColumns),
    ...goalSessionsNodes("previous"),
    channelVisitorCampaignsNode("previous"),
    channelFirstTouchNode(goalFirstTouchColumns, "previous"),
    ...goalPeriodDataNodes(true),
    node({
      name: "endpoint",
      sql: `
        {% if ${comparingPeriodSql} %}${goalComparedSql(true)}
        {% else %}
        SELECT channel, sessions, denominator, conversions, conversion_rate_percent
        FROM current_period_data
        ORDER BY conversions DESC, sessions DESC
        {% end %}
      `,
    }),
  ],
  params: {
    ...channelParams,
    ...goalParams,
  },
  output: {
    channel: t.string(),
    ...goalOutput,
  },
});

export type ConversionsParams = InferParams<typeof conversions>;
export type ConversionsOutput = InferOutputRow<typeof conversions>;

/**
 * Conversion summary - the same measures across every channel for one goal, so the UI shows the
 * headline without adding rows up.
 */
export const conversionSummary = defineEndpoint("conversion_summary", {
  description:
    `For one goal: sessions, the denominator chosen by goal_denominator, conversions and the overall conversion rate (percent) across every channel. With page, only the sessions that viewed that page. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    channelDateNode(comparedWindowSql),
    ...goalSessionsNodes(),
    channelVisitorCampaignsNode(),
    channelFirstTouchNode(goalFirstTouchColumns),
    ...goalSessionsNodes("previous"),
    channelVisitorCampaignsNode("previous"),
    channelFirstTouchNode(goalFirstTouchColumns, "previous"),
    ...goalPeriodDataNodes(false),
    node({
      name: "endpoint",
      sql: `
        {% if ${comparingPeriodSql} %}${goalComparedSql(false)}
        {% else %}
        SELECT sessions, denominator, conversions, conversion_rate_percent
        FROM current_period_data
        {% end %}
      `,
    }),
  ],
  params: {
    ...channelParams,
    ...goalParams,
  },
  output: goalOutput,
});

export type ConversionSummaryParams = InferParams<typeof conversionSummary>;
export type ConversionSummaryOutput = InferOutputRow<typeof conversionSummary>;

const normalizedPath = pagePathSql("pathname");

type EdgeSpec = {
  readonly name: "entry_pages" | "exit_pages" | "next_pages" | "previous_pages" | "paths_to_page" | "paths_from_page";
  readonly description: string;
  readonly rate: "bounce_rate" | "exit_rate" | "share";
  readonly sessionsSql: (period: "current" | "previous") => string;
  readonly newOrGoneBy?: "sessions";
  readonly shareOfAllAs?: string;
  readonly chosenPage?: true;
  readonly label?: StepLabel;
  readonly guardSql?: string;
};

const CHOSEN_PAGE_DESCRIPTION =
  "The page to follow, e.g. /pricing, spelled exactly as top_pages lists it (a percent-encoded path stays encoded, not decoded); a trailing slash is ignored";
const CHOSEN_PAGE_RAW = textParamSql({ name: "pathname", description: CHOSEN_PAGE_DESCRIPTION });
const CHOSEN_PAGE_SQL = pagePathSql(CHOSEN_PAGE_RAW);

const edgeComparingSql = "defined(include_previous_period) and include_previous_period == 'true'";

const edgeRateSql = (numerator: string, denominator: string): string =>
  `if(${denominator} = 0, NULL, round(${numerator} * 100.0 / ${denominator}, 2))`;

type StepLabel = { readonly column: string; readonly emptySql: string };

const PATHNAME_LABEL: StepLabel = { column: "pathname", emptySql: "''" };

type StepRanking = {
  readonly rate: EdgeSpec["rate"];
  readonly newOrGoneBy?: "sessions";
  readonly shareOfAllAs?: string;
  readonly sessionsSql: EdgeSpec["sessionsSql"];
  readonly label?: StepLabel;
  readonly totalAs?: string;
};

const edgePeriodNode = (spec: StepRanking, period: "current" | "previous") => {
  const { column, emptySql } = spec.label ?? PATHNAME_LABEL;
  const empty = `SELECT ${emptySql} AS ${column}, 0 AS ${period}_sessions, 0 AS ${period}_numerator, 0 AS ${period}_denominator WHERE 1 = 0`;
  return node({
    name: `${period}_period_data`,
    sql: period === "current" ? spec.sessionsSql(period) : `{% if ${edgeComparingSql} %}${spec.sessionsSql(period)}{% else %}${empty}{% end %}`,
  });
};

/** Each row's sessions as a share of every row's, before the list is paged. */
const shareOfAllSql = (sessions: string): string => edgeRateSql(sessions, `sum(${sessions}) OVER ()`);

const edgeRankedSql = ({ rate, newOrGoneBy, shareOfAllAs, label = PATHNAME_LABEL, totalAs }: StepRanking): string => {
  const presence = newOrGoneBy === "sessions" ? ["sessions", "previous_sessions"] : ["denominator", "previous_denominator"];
  const pathname = label.column;
  const comparedTotals = totalAs === undefined ? "" : `
            max(denominator) OVER () AS ${totalAs},
            max(previous_denominator) OVER () AS previous_${totalAs},`;
  const total = totalAs === undefined ? "" : `
            max(current_denominator) OVER () AS ${totalAs},`;
  const comparedShares = shareOfAllAs === undefined ? "" : `
            ${shareOfAllSql("sessions")} AS ${shareOfAllAs}_percent,
            ${shareOfAllSql("previous_sessions")} AS previous_${shareOfAllAs}_percent,
            if(isNull(${shareOfAllAs}_percent) OR isNull(previous_${shareOfAllAs}_percent), NULL, round(${shareOfAllAs}_percent - previous_${shareOfAllAs}_percent, 2)) AS ${shareOfAllAs}_change,`;
  const share = shareOfAllAs === undefined ? "" : `
            ${shareOfAllSql("current_sessions")} AS ${shareOfAllAs}_percent,`;
  return `
        {% if ${edgeComparingSql} %}
        SELECT
            ${pathname},
            sessions,
            previous_sessions,
            toInt64(sessions) - toInt64(previous_sessions) AS sessions_change,
            multiIf(${presence[1]} = 0 AND ${presence[0]} > 0, 'new', ${presence[0]} = 0 AND ${presence[1]} > 0, 'gone', '') AS status,
            CASE
                WHEN previous_sessions = 0 AND sessions > 0 THEN 100.0
                WHEN previous_sessions = 0 THEN 0.0
                ELSE round(((sessions - previous_sessions) * 100.0) / previous_sessions, 2)
            END AS sessions_growth_percentage,
            ${edgeRateSql("numerator", "denominator")} AS ${rate}_percent,
            ${edgeRateSql("previous_numerator", "previous_denominator")} AS previous_${rate}_percent,
            if(isNull(${rate}_percent) OR isNull(previous_${rate}_percent), NULL, round(${rate}_percent - previous_${rate}_percent, 2)) AS ${rate}_change,${comparedShares}${comparedTotals}
            greatest(max(sessions) OVER (), max(previous_sessions) OVER ()) AS scale
        FROM (
            SELECT
                ${pathname},
                sum(sessions) AS sessions,
                sum(numerator) AS numerator,
                sum(denominator) AS denominator,
                sum(previous_sessions) AS previous_sessions,
                sum(previous_numerator) AS previous_numerator,
                sum(previous_denominator) AS previous_denominator
            FROM (
                SELECT ${pathname}, current_sessions AS sessions, current_numerator AS numerator, current_denominator AS denominator, 0 AS previous_sessions, 0 AS previous_numerator, 0 AS previous_denominator
                FROM current_period_data
                UNION ALL
                SELECT ${pathname}, 0 AS sessions, 0 AS numerator, 0 AS denominator, previous_sessions, previous_numerator, previous_denominator
                FROM previous_period_data
            )
            GROUP BY ${pathname}
        )
        WHERE sessions > 0 OR previous_sessions > 0
        ORDER BY sessions DESC, previous_sessions DESC, ${pathname} ASC
        ${pageLimitSql(50)}
        {% else %}
        SELECT
            ${pathname},
            current_sessions AS sessions,
            ${edgeRateSql("current_numerator", "current_denominator")} AS ${rate}_percent,${share}${total}
            max(current_sessions) OVER () AS scale
        FROM current_period_data
        WHERE current_sessions > 0
        ORDER BY current_sessions DESC, ${pathname} ASC
        ${pageLimitSql(50)}
        {% end %}
      `;
};

const edgeNodes = (spec: EdgeSpec) => [
  node({
    name: "date_calculations",
    description: "The range and the period it is compared with: the one asked for, or the equal-length period before it",
    sql: `${spec.guardSql ?? ""}
    SELECT
        {% if defined(date_from) %} toDate({{ String(date_from, description="First day, inclusive, read in tz") }}) {% else %} today() - 6 {% end %} AS current_start,
        {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end,
        dateDiff('day', current_start, current_end) + 1 AS period_days,
        current_start - period_days AS previous_start,
${comparedWindowSql}
  `,
  }),
  node({
    name: "engaged_sessions",
    description: "Sessions where the visitor did something besides view pages. Automatic web vitals do not count.",
    sql: `
    SELECT DISTINCT tenant_id, session_id
    FROM analytics_events
    WHERE action NOT IN ('page_hit', 'web_vital')
        AND ${withinEitherPeriodSql("timestamp")}${tenantScopeSql}
        {% if defined(domain) %}
        AND domain = ${domainParamSql()}
        {% end %}
  `,
  }),
  node({
    name: "edge_sessions",
    description:
      "One row per session, placed in the period that holds its first page view: the page it started on, the page it ended on, every page it viewed, and whether it bounced",
    sql: `
    SELECT
        session_id,
        toUInt8(${withinPeriodSql("min(timestamp)", "current")}) AS in_current,
        toUInt8(${withinPeriodSql("min(timestamp)", "previous")}) AS in_previous,
        argMin(${normalizedPath}, timestamp) AS entry_path,
        argMax(${normalizedPath}, timestamp) AS exit_path,
        groupUniqArray(${normalizedPath}) AS viewed_paths,${
          spec.chosenPage === undefined
            ? ""
            : `
        arrayCompact(arrayMap(visit -> visit.2, arraySort(visit -> visit.1, groupArray((timestamp, ${normalizedPath}))))) AS journey,`
        }
        toUInt8(count() = 1 AND (tenant_id, session_id) NOT IN (SELECT tenant_id, session_id FROM engaged_sessions)) AS is_bounce
    FROM analytics_hits
    WHERE ${withinEitherPeriodSql("timestamp")}
        {% if Int32(include_bots, 0) != 1 and String(device, '') != 'bot' %}
        AND is_bot = 0
        {% end %}${tenantScopeSql}
        {% if defined(domain) %}
        AND domain = ${domainParamSql()}
        {% end %}${crossFilters}${sessionFilterSql(withinEitherPeriodSql("timestamp"))}
    GROUP BY session_id, tenant_id, domain
  `,
  }),
  edgePeriodNode(spec, "current"),
  edgePeriodNode(spec, "previous"),
  node({
    name: "ranked",
    description: "Union both periods by page, mark new and gone rows, and work out each period's rate",
    sql: edgeRankedSql(spec),
  }),
  spec.label === undefined ? rankedBarPercentNode("pathname") : rankedBarPercentNode(spec.label.column, { ties: "by_label" }),
];

const edgeParams = (spec: EdgeSpec) => ({
  date_from: p.string().optional().describe("Start date"),
  date_to: p.string().optional().describe("End date"),
  tenant_id: tenantParam,
  domain: p.string().optional().describe("Filter by domain"),
  ...crossFilterParams,
  ...sessionFilterParams,
  ...(spec.chosenPage === undefined ? {} : { pathname: p.string().optional().describe(CHOSEN_PAGE_DESCRIPTION) }),
  include_previous_period: p.string().optional().describe("Include previous period"),
  skip: p.int32().optional(0).describe("Skip for pagination"),
  limit: p.int32().optional(50).describe("Limit for pagination"),
  ...tzParam,
  ...windowParams,
  ...compareWindowParams,
});

const edgeDescription = (spec: EdgeSpec): string => `${spec.description}. With page, only the sessions that viewed that page. ${ACQUISITION_NOTE}`;

const edgePages = (spec: EdgeSpec) =>
  defineEndpoint(spec.name, {
    description: edgeDescription(spec),
    tokens: [{ token: dashboardToken, scope: "READ" }],
    nodes: edgeNodes(spec),
    params: edgeParams(spec),
    output: {
      pathname: t.string(),
      sessions: t.uint64(),
      bar_percent: t.float64(),
    },
  });

const stepsOfSql = (stepSql: string): string =>
  `arrayDistinct(arrayMap(position -> ${stepSql}, arrayFilter(position -> journey[position] = ${CHOSEN_PAGE_SQL}, arrayEnumerate(journey))))`;

const stepSessionsSql =
  (stepSql: string) =>
  (period: "current" | "previous"): string => `
        SELECT
            step AS pathname,
            count() AS ${period}_sessions,
            count() AS ${period}_numerator,
            any(viewers) AS ${period}_denominator
        FROM (
            SELECT steps, sum(toUInt8(notEmpty(steps))) OVER () AS viewers
            FROM (SELECT ${stepsOfSql(stepSql)} AS steps FROM edge_sessions WHERE in_${period} = 1)
        )
        ARRAY JOIN steps AS step
        GROUP BY pathname`;

const entrySessionsSql = (period: "current" | "previous"): string => `
        SELECT
            entry_path AS pathname,
            count() AS ${period}_sessions,
            sum(is_bounce) AS ${period}_numerator,
            count() AS ${period}_denominator
        FROM edge_sessions
        WHERE in_${period} = 1
        GROUP BY pathname`;

const exitSessionsSql = (period: "current" | "previous"): string => `
        SELECT
            viewed_path AS pathname,
            sum(is_exit) AS ${period}_sessions,
            sum(is_exit) AS ${period}_numerator,
            count() AS ${period}_denominator
        FROM (
            SELECT arrayJoin(viewed_paths) AS viewed_path, toUInt8(exit_path = viewed_path) AS is_exit
            FROM edge_sessions
            WHERE in_${period} = 1
        )
        GROUP BY pathname`;

/**
 * Entry pages - the page each session started on, most sessions first
 */
export const entryPages = edgePages({
  name: "entry_pages",
  description:
    "Pages where sessions start, ordered by most sessions, with each page's bounce rate (percent: sessions that viewed one page and did nothing else), its landing share (percent: its sessions of every session the list covers; without page, the landing share engagement gives with that page) and, with include_previous_period, the same for the period before and the landing share's change in points",
  rate: "bounce_rate",
  shareOfAllAs: "landing_share",
  sessionsSql: entrySessionsSql,
});

/**
 * Exit pages - the page each session ended on, most sessions first
 */
export const exitPages = edgePages({
  name: "exit_pages",
  description:
    "Pages where sessions end, ordered by most sessions, with each page's exit rate (percent: sessions that ended there of those that viewed it) and, with include_previous_period, the same for the period before",
  rate: "exit_rate",
  sessionsSql: exitSessionsSql,
});

/**
 * Next pages - where sessions went right after a chosen page, most sessions first
 */
export const nextPages = edgePages({
  name: "next_pages",
  description:
    "For one page (pathname), the pages sessions viewed right after it, most sessions first, each session counted once per next page, with (exit) for sessions that ended there; each step's share (percent of the sessions that viewed the page) and, with include_previous_period, the same for the period before",
  rate: "share",
  newOrGoneBy: "sessions",
  chosenPage: true,
  sessionsSql: stepSessionsSql("if(position = length(journey), '(exit)', journey[position + 1])"),
});

/**
 * Previous pages - where sessions came from right before a chosen page, most sessions first
 */
export const previousPages = edgePages({
  name: "previous_pages",
  description:
    "For one page (pathname), the pages sessions viewed right before it, most sessions first, each session counted once per previous page, with (entry) for sessions that began there; each step's share (percent of the sessions that viewed the page) and, with include_previous_period, the same for the period before",
  rate: "share",
  newOrGoneBy: "sessions",
  chosenPage: true,
  sessionsSql: stepSessionsSql("if(position = 1, '(entry)', journey[position - 1])"),
});

export type NextPagesParams = InferParams<typeof nextPages>;
export type NextPagesOutput = InferOutputRow<typeof nextPages>;
export type PreviousPagesParams = InferParams<typeof previousPages>;
export type PreviousPagesOutput = InferOutputRow<typeof previousPages>;

export type EntryPagesParams = InferParams<typeof entryPages>;
export type EntryPagesOutput = InferOutputRow<typeof entryPages>;
export type ExitPagesParams = InferParams<typeof exitPages>;
export type ExitPagesOutput = InferOutputRow<typeof exitPages>;

export const FUNNEL_MIN_STEPS = 2;
export const FUNNEL_MAX_STEPS = 8;
export const FUNNEL_STEPS_MAX_LENGTH = 4000;
const FUNNEL_STEP_PATH_MAX_LENGTH = 200;
const FUNNEL_STEP_EVENT_MAX_LENGTH = 100;
export const FUNNEL_MAX_RANGE_DAYS = 366;
const SECONDS_PER_DAY = 86_400;
/** A day longer than the longest range, so a range of whole local days stays inside it across a clock change. */
const FUNNEL_WINDOW_SECONDS = (FUNNEL_MAX_RANGE_DAYS + 1) * SECONDS_PER_DAY;
/**
 * What one journey belongs to: the key its events share, the test that an event has one, and how long a
 * journey may last. Funnels and conversion paths follow sessions; a visitor over a window of days would be
 * another unit.
 */
type JourneyUnit = { readonly keySql: string; readonly presentSql: string; readonly windowSeconds: number };

const SESSION_UNIT: JourneyUnit = {
  keySql: "session_id",
  presentSql: "session_id IS NOT NULL AND session_id != ''",
  windowSeconds: FUNNEL_WINDOW_SECONDS,
};

/** Each event once per period it falls in, so a journey is judged on that period's events alone. */
const eventPeriodsJoinSql = `ARRAY JOIN arrayFilter(p -> p != '', [
                if(${withinPeriodSql("timestamp", "current")}, 'current', ''),
                if(${withinPeriodSql("timestamp", "previous")}, 'previous', '')
            ]) AS period`;

const eventInPeriodsSql = `{% if ${isComparingSql} %}
                AND ${withinEitherPeriodSql("timestamp")}
                {% else %}
                AND ${withinPeriodSql("timestamp", "current")}
                {% end %}`;

/** Where a journey first arrived from, past touches that do not say: its country, its browser, and whether a bot made it. */
const FIRST_TOUCH_COLUMNS = `
            argMin(location, (location = '', timestamp)) AS location,
            argMin(user_agent, (user_agent = '', timestamp)) AS user_agent,
            max(is_bot) AS is_bot`;

type Periods = "both" | "current";

/** The journeys of a source the filters keep, judged by where each first arrived from. */
const firstTouchFilteredSql = (columns: string, source: string, periods: Periods = "both"): string => `
        SELECT ${columns}
        FROM (
            SELECT ${columns}, tenant_id, session_id, location, is_bot,
                ${deviceSql} AS device,
                ${browserSql} AS browser
            FROM ${source}
        )
        WHERE 1
            {% if Int32(include_bots, 0) != 1 and String(device, '') != 'bot' %}
            AND is_bot = 0
            {% end %}${crossFilters}
            {% if ${hasSessionFilterSql} %}
            AND ((in_current = 1 AND ${narrowedInSql(withinPeriodSql("timestamp", "current"))})
${periods === "both" ? `
                {% if ${isComparingSql} %}
                OR (in_previous = 1 AND ${narrowedInSql(withinPeriodSql("timestamp", "previous"))})
                {% end %}` : ""})
            {% end %}`;

const rangeCapSql = (refusal: string): string => `(SELECT throwIf(
                {% if defined(from_at) %} dateDiff('second', current_start_at, current_end_at) > ${FUNNEL_MAX_RANGE_DAYS * SECONDS_PER_DAY}
                {% else %} dateDiff('day', current_start_at, current_end_at, ${tzSql}) > ${FUNNEL_MAX_RANGE_DAYS} {% end %},
                '${refusal}'
            ) FROM date_calculations)`;

const FUNNEL_STEPS_RAW = textParamSql({
  name: "steps",
  description: `JSON list of ${FUNNEL_MIN_STEPS} to ${FUNNEL_MAX_STEPS} steps, each an object with one of path, event or events as goals take them`,
  required: true,
});
const funnelStepsSql = `JSONExtractArrayRaw(${FUNNEL_STEPS_RAW})`;

const funnelConditionKeySql = `condition -> (
                        JSONExtractString(condition, 'op'),
                        arraySort(JSONExtract(condition, 'values', 'Array(String)')),
                        JSONExtractBool(condition, 'not'),
                        JSONExtractBool(condition, 'ignore_case')
                    )`;

const funnelStepKeySql = (step: string): string => `multiIf(
                    JSONHas(${step}, 'path'), concat('path:', ${pathKey(`JSONExtractString(${step}, 'path')`)}),
                    JSONHas(${step}, 'event'), concat('event:', JSONExtractString(${step}, 'event')),
                    concat('events:', toString(arraySort(arrayMap(${funnelConditionKeySql}, JSONExtractArrayRaw(${step}, 'events')))))
                )`;

const funnelStepStructureSql = `arrayAll(
                    step -> JSONType(step) = 'Object'
                        AND length(JSONExtractKeys(step)) = 1
                        AND multiIf(
                            JSONHas(step, 'path'), JSONType(step, 'path') = 'String'
                                AND startsWith(JSONExtractString(step, 'path'), '/')
                                AND lengthUTF8(JSONExtractString(step, 'path')) <= ${FUNNEL_STEP_PATH_MAX_LENGTH},
                            JSONHas(step, 'event'), JSONType(step, 'event') = 'String'
                                AND length(JSONExtractString(step, 'event')) BETWEEN 1 AND ${FUNNEL_STEP_EVENT_MAX_LENGTH},
                            JSONHas(step, 'events'), JSONType(step, 'events') = 'Array'
                                AND ${eventConditionsStructureSql("JSONExtractArrayRaw(step, 'events')")},
                            0
                        ),
                    ${funnelStepsSql}
                )`;

const funnelStepsGuardSql = `(SELECT throwIf(
                NOT (
                    isValidJSON(${FUNNEL_STEPS_RAW})
                    AND JSONType(${FUNNEL_STEPS_RAW}) = 'Array'
                    AND length(${funnelStepsSql}) BETWEEN ${FUNNEL_MIN_STEPS} AND ${FUNNEL_MAX_STEPS}
                    AND ${funnelStepStructureSql}
                    AND NOT arrayExists(
                        position -> ${funnelStepKeySql(`${funnelStepsSql}[position]`)} = ${funnelStepKeySql(`${funnelStepsSql}[position + 1]`)},
                        range(1, length(${funnelStepsSql}))
                    )
                ),
                'steps must be a list of ${FUNNEL_MIN_STEPS} to ${FUNNEL_MAX_STEPS} steps, each exactly one of a path, an event or a list of event conditions, with no step repeating the one before'
            ))`;

const funnelRangeGuardSql = rangeCapSql(`A funnel covers at most ${FUNNEL_MAX_RANGE_DAYS} days`);

const funnelStepMatchSql = (position: number): string => {
  const step = `funnel_steps[${position}]`;
  return `length(funnel_steps) >= ${position} AND multiIf(
                    JSONHas(${step}, 'path'), action = 'page_hit' AND path_key = ${pathKey(`JSONExtractString(${step}, 'path')`)},
                    JSONHas(${step}, 'event'), action = JSONExtractString(${step}, 'event'),
                    JSONHas(${step}, 'events'), action NOT IN ('page_hit', 'web_vital') AND ${eventConditionsSql(`JSONExtractArrayRaw(${step}, 'events')`)},
                    0
                )`;
};

const funnelStepPositions = Array.from({ length: FUNNEL_MAX_STEPS }, (_, index) => index + 1);

const funnelPercentSql = (part: string, whole: string): string =>
  `if(${whole} = 0, CAST(NULL AS Nullable(Float64)), toNullable(round(${part} * 100.0 / ${whole}, 2)))`;

/**
 * Funnel - how many sessions reached each of 2 to 8 steps in order, other pages and events
 * allowed in between, with each step's share of the start and of the step before, the sessions
 * lost on the way and, with a compared period, the same for that period. A step is a page path,
 * an event name or a list of event-name conditions, as goals take them. Filters judge the session
 * by where it first arrived from; bots are left out unless include_bots=1. Each period is judged on
 * its own events, so a session that crosses from the compared period into the range counts in both.
 * A range covers at most 366 days.
 */
export const funnel = defineEndpoint("funnel", {
  description:
    `Sessions reaching each funnel step in order (steps: JSON list of {path}, {event} or {events}), with percent of the first step, percent of the step before, sessions dropped since the step before and, with include_previous_period, the same for the period before and the change in points. With page, only the journeys of sessions that viewed it in that journey's period. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "date_calculations",
      description: "The range and the period it is compared with: the one asked for, or the equal-length period before it",
      sql: `
        {% if defined(steps) and len(steps) > ${FUNNEL_STEPS_MAX_LENGTH} %}
        {{ custom_error({'error': 'steps must be at most ${FUNNEL_STEPS_MAX_LENGTH} characters'}) }}
        {% end %}
        SELECT
            ${startAtFirstDataSql},
            {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end,
            dateDiff('day', current_start, current_end) + 1 AS period_days,
            current_start - period_days AS previous_start,
${comparedWindowSql}
      `,
    }),
    node({
      name: "funnel_sessions",
      description:
        "One row per session and period it did anything in, judged on that period's events alone: how far down the funnel it got and where it first arrived from",
      sql: `
        WITH ${funnelStepsSql} AS funnel_steps
        SELECT
            tenant_id,
            ${SESSION_UNIT.keySql} AS session_id,
            toUInt8(period = 'current') AS in_current,
            toUInt8(period = 'previous') AS in_previous,
            windowFunnel(${SESSION_UNIT.windowSeconds})(
                timestamp,
                ${funnelStepPositions.map(funnelStepMatchSql).join(",\n                ")}
            ) AS level,${FIRST_TOUCH_COLUMNS}
        FROM (
            SELECT tenant_id, domain, ${SESSION_UNIT.keySql}, timestamp, action, location, user_agent, is_bot,
                ${pathKey("pathname")} AS path_key,
                period
            FROM analytics_events
            ${eventPeriodsJoinSql}
            WHERE action != 'web_vital'
                AND ${SESSION_UNIT.presentSql}
                ${eventInPeriodsSql}${tenantScopeSql}
                {% if defined(domain) %}
                AND domain = ${domainParamSql()}
                {% end %}
                AND ${funnelStepsGuardSql} = 0
                AND ${funnelRangeGuardSql} = 0
        )
        GROUP BY tenant_id, domain, ${SESSION_UNIT.keySql}, period
      `,
    }),
    node({
      name: "filtered_sessions",
      description: "The sessions the filters keep, judged by where each first arrived from",
      sql: `${firstTouchFilteredSql("in_current, in_previous, level", "funnel_sessions")}
      `,
    }),
    node({
      name: "step_counts",
      description: "Sessions at or past each step, per period, with a row for every step even when nobody reached it",
      sql: `
        WITH ${funnelStepsSql} AS funnel_steps
        SELECT
            toUInt8(steps.step) AS step,
            toUInt64(ifNull(reached.sessions, 0)) AS sessions,
            toUInt64(ifNull(reached.previous_sessions, 0)) AS previous_sessions
        FROM (SELECT arrayJoin(range(1, length(funnel_steps) + 1)) AS step) AS steps
        LEFT JOIN (
            SELECT step, countIf(in_current = 1) AS sessions, countIf(in_previous = 1) AS previous_sessions
            FROM filtered_sessions
            ARRAY JOIN range(1, toUInt64(level) + 1) AS step
            GROUP BY step
        ) AS reached ON reached.step = steps.step
      `,
    }),
    node({
      name: "funnel_steps",
      description: "Each step's share of the start and of the step before, the sessions lost, and the compared period",
      sql: `
        SELECT
            step,
            sessions,
            ${funnelPercentSql("sessions", "start_sessions")} AS percent_of_start,
            if(step = 1, CAST(NULL AS Nullable(Float64)), ${funnelPercentSql("sessions", "before_sessions")}) AS percent_of_previous,
            toUInt64(if(step = 1, 0, before_sessions - sessions)) AS dropped_sessions,
            ifNull(percent_of_start, 0) AS bar_percent
            {% if ${isComparingSql} %},
            previous_sessions,
            ${funnelPercentSql("previous_sessions", "previous_start_sessions")} AS previous_percent_of_start,
            if(isNull(percent_of_start) OR isNull(previous_percent_of_start), CAST(NULL AS Nullable(Float64)), round(percent_of_start - previous_percent_of_start, 2)) AS percent_of_start_change,
            ${countChangeSql("sessions", "previous_sessions")} AS sessions_change,
            ${growthPercentSql("sessions", "previous_sessions")} AS sessions_growth_percent
            {% end %}
        FROM (
            SELECT
                step,
                sessions,
                previous_sessions,
                max(if(step = 1, sessions, 0)) OVER () AS start_sessions,
                max(if(step = 1, previous_sessions, 0)) OVER () AS previous_start_sessions,
                lagInFrame(sessions, 1, 0) OVER (ORDER BY step ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS before_sessions
            FROM step_counts
        )
        ORDER BY step
      `,
    }),
  ],
  params: {
    steps: p.string().describe("JSON list of 2 to 8 steps, each {path}, {event} or {events: [conditions]}"),
    date_from: p.string().optional().describe("Start date"),
    date_to: p.string().optional().describe("End date"),
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Filter by domain"),
    ...crossFilterParams,
    ...sessionFilterParams,
    include_previous_period: p.string().optional().describe("Include previous period"),
    ...tzParam,
    ...windowParams,
    ...compareWindowParams,
  },
  output: {
    step: t.uint8(),
    sessions: t.uint64(),
    percent_of_start: t.float64().nullable(),
    percent_of_previous: t.float64().nullable(),
    dropped_sessions: t.uint64(),
    bar_percent: t.float64(),
  },
});

export type FunnelParams = InferParams<typeof funnel>;
export type FunnelOutput = InferOutputRow<typeof funnel>;

export const CONVERSION_PATH_DEPTH = 3;
export const CONVERSION_PATH_MAX_DEPTH = 5;
const ENTRY_STEP = "(entry)";

const DEPTH_RAW = `Int32(depth, ${CONVERSION_PATH_DEPTH})`;
const DEPTH_REFUSAL = `depth must be 1 to ${CONVERSION_PATH_MAX_DEPTH}`;

/** Refused before any SQL runs, and clamped where it is read, so no expression ever sees a depth out of range. */
const depthGuardSql = `{% if ${DEPTH_RAW} < 1 or ${DEPTH_RAW} > ${CONVERSION_PATH_MAX_DEPTH} %}{{ custom_error({'error': '${DEPTH_REFUSAL}'}) }}{% end %}`;
const depthSql = `least(greatest({{ ${DEPTH_RAW} }}, 1), ${CONVERSION_PATH_MAX_DEPTH})`;

/** Whether a touch reaches the goal: a view of the goal page, or an event the goal names or matches. */
const goalTouchSql = `{% if defined(goal_path) %}(action = 'page_hit' AND path_key = ${pathKey(GOAL_PATH_RAW)}){% else %}${goalEventMatchSql}{% end %}`;

const STEPS_LABEL: StepLabel = { column: "steps", emptySql: "CAST([] AS Array(String))" };

const conversionPathSessionsSql = (period: "current" | "previous"): string => `
        SELECT
            steps,
            count() AS ${period}_sessions,
            count() AS ${period}_numerator,
            any(converted) AS ${period}_denominator
        FROM (
            SELECT steps, count() OVER () AS converted
            FROM conversion_paths_of_sessions
            WHERE in_${period} = 1
        )
        GROUP BY steps`;

/** Paths rank like next and previous pages: sessions per path, each a share of the period's converting sessions. */
const CONVERSION_PATH_RANKING: StepRanking = {
  rate: "share",
  newOrGoneBy: "sessions",
  sessionsSql: conversionPathSessionsSql,
  label: STEPS_LABEL,
  totalAs: "conversions",
};

/** Each converting session's path to the goal, shared by the paths and the flows, so both judge goal, depth, range and filters alike. */
const conversionPathNodes = (periods: Periods = "both") => [
  node({
    name: "date_calculations",
    description: "The range and the period it is compared with: the one asked for, or the equal-length period before it",
    sql: `
      ${depthGuardSql}
      SELECT
          *,${previousWindowSql}
      FROM (
          SELECT
              current_start,
              current_end,
              dateDiff('day', current_start, current_end) + 1 AS period_days,
              current_start - period_days AS previous_start,${currentWindowSql}
          FROM (
              SELECT
                  ${startAtFirstDataSql},
                  {% if defined(date_to) %} toDate({{ String(date_to, description="Last day, inclusive, read in tz") }}) {% else %} today() {% end %} AS current_end
          )
      )
    `,
  }),
  node({
    name: "conversion_journeys",
    description:
      "One row per session and period in which it reached the goal, judged on that period's events alone: the pages it viewed before it first did, in order, repeats collapsed, and where it first arrived from",
    sql: `
      ${goalChoiceSql}
      SELECT
          tenant_id,
          session_id,
          toUInt8(period = 'current') AS in_current,
          toUInt8(period = 'previous') AS in_previous,
          location,
          user_agent,
          is_bot,
          arrayCompact(arrayMap(touch -> touch.3, arraySlice(touches, 1, toInt64(goal_index) - 1))) AS journey
      FROM (
          SELECT
              tenant_id,
              ${SESSION_UNIT.keySql} AS session_id,
              period,
              arraySort(touch -> (touch.1, touch.2), groupArrayIf((timestamp, is_goal, path_key), action = 'page_hit' OR is_goal = 1)) AS touches,
              arrayFirstIndex(touch -> touch.2 = 1, touches) AS goal_index,${FIRST_TOUCH_COLUMNS}
          FROM (
              SELECT tenant_id, domain, ${SESSION_UNIT.keySql}, timestamp, action, location, user_agent, is_bot, period,
                  ${pathKey("pathname")} AS path_key,
                  toUInt8(${goalTouchSql}) AS is_goal
              FROM analytics_events
              ${eventPeriodsJoinSql}
              WHERE action != 'web_vital'
                  AND ${SESSION_UNIT.presentSql}
                  ${eventInPeriodsSql}${tenantScopeSql}
                  {% if defined(domain) %}
                  AND domain = ${domainParamSql()}
                  {% end %}
                  {% if defined(goal_event_match) %}
                  AND ${goalMatchStructureSql} = 0
                  {% end %}
                  AND ${rangeCapSql(`Conversion paths cover at most ${FUNNEL_MAX_RANGE_DAYS} days`)} = 0
          )
          GROUP BY tenant_id, domain, ${SESSION_UNIT.keySql}, period
          HAVING goal_index > 0
      )
    `,
  }),
  node({
    name: "filtered_journeys",
    description: "The converting sessions the filters keep, judged by where each first arrived from",
    sql: `${firstTouchFilteredSql("in_current, in_previous, journey", "conversion_journeys", periods)}
    `,
  }),
  node({
    name: "conversion_paths_of_sessions",
    description: "Each converting session's path: its last pages before the goal, led by (entry) when they reach back to the start of the session",
    sql: `
      SELECT
          in_current,
          in_previous,
          if(
              length(journey) <= ${depthSql},
              arrayPushFront(journey, '${ENTRY_STEP}'),
              arraySlice(journey, toInt64(length(journey)) - ${depthSql} + 1)
          ) AS steps
      FROM filtered_journeys
    `,
  }),
];

const conversionPathParams = {
  date_from: p.string().optional().describe("Start date"),
  date_to: p.string().optional().describe("End date"),
  tenant_id: tenantParam,
  domain: p.string().optional().describe("Filter by domain"),
  ...crossFilterParams,
  ...sessionFilterParams,
  ...goalTargetParams,
  depth: p.int32().optional(CONVERSION_PATH_DEPTH).describe(`How many pages before the goal a path follows, 1 to ${CONVERSION_PATH_MAX_DEPTH}`),
  ...tzParam,
  ...windowParams,
};

/**
 * Conversion paths - for one goal, the pages each converting session viewed before it first reached
 * the goal, grouped into identical paths, most sessions first.
 */
export const conversionPaths = defineEndpoint("conversion_paths", {
  description:
    `For one goal (goal_path, goal_event or goal_event_match), the paths of pages that converting sessions took to the goal, most sessions first: the last pages before the first conversion, repeats collapsed, led by (entry) when the path reaches the start of the session; each path's share (percent of converting sessions), the converting sessions in all and, with include_previous_period, the same for the period before with new and gone paths and the share's change in points. With page, only the journeys of sessions that viewed it in that journey's period. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    ...conversionPathNodes(),
    edgePeriodNode(CONVERSION_PATH_RANKING, "current"),
    edgePeriodNode(CONVERSION_PATH_RANKING, "previous"),
    node({
      name: "ranked",
      description: "Union both periods by path, mark new and gone paths, and work out each period's share of the converting sessions",
      sql: edgeRankedSql(CONVERSION_PATH_RANKING),
    }),
    rankedBarPercentNode("steps", { ties: "by_label" }),
  ],
  params: {
    ...conversionPathParams,
    skip: p.int32().optional(0).describe("Skip for pagination"),
    limit: p.int32().optional(50).describe("Limit for pagination"),
    include_previous_period: p.string().optional().describe("Include previous period"),
    ...compareWindowParams,
  },
  output: {
    steps: t.array(t.string()),
    sessions: t.uint64(),
    share_percent: t.float64().nullable(),
    conversions: t.uint64(),
    bar_percent: t.float64(),
  },
});

export type ConversionPathsParams = InferParams<typeof conversionPaths>;
export type ConversionPathsOutput = InferOutputRow<typeof conversionPaths>;

const EXIT_STEP = "(exit)";

const viewOfChosenPageSql = (find: "arrayFirstIndex" | "arrayLastIndex"): string =>
  `toInt64(${find}(visit -> visit = ${CHOSEN_PAGE_SQL}, journey))`;

/** Each session that viewed the chosen page, once, with its path to or from it as steps, each a share of those sessions. */
const pagePathSessionsSql =
  (stepsSql: string) =>
  (period: "current" | "previous"): string => `
        SELECT
            steps,
            count() AS ${period}_sessions,
            count() AS ${period}_numerator,
            any(viewers) AS ${period}_denominator
        FROM (
            SELECT ${stepsSql} AS steps, count() OVER () AS viewers
            FROM (
                SELECT
                    journey,
                    ${viewOfChosenPageSql("arrayFirstIndex")} AS first_view,
                    ${viewOfChosenPageSql("arrayLastIndex")} AS last_view
                FROM edge_sessions
                WHERE in_${period} = 1
            )
            WHERE first_view > 0
        )
        GROUP BY steps`;

const PATHS_TO_PAGE_STEPS_SQL = `if(
                first_view - 1 <= ${depthSql},
                arrayPushFront(arraySlice(journey, 1, first_view - 1), '${ENTRY_STEP}'),
                arraySlice(journey, first_view - ${depthSql}, ${depthSql})
            )`;

const PATHS_FROM_PAGE_STEPS_SQL = `if(
                toInt64(length(journey)) - last_view <= ${depthSql},
                arrayPushBack(arraySlice(journey, last_view + 1), '${EXIT_STEP}'),
                arraySlice(journey, last_view + 1, ${depthSql})
            )`;

const pagePaths = (spec: Omit<EdgeSpec, "rate" | "newOrGoneBy" | "chosenPage" | "label" | "guardSql">) => {
  const full: EdgeSpec = { ...spec, rate: "share", newOrGoneBy: "sessions", chosenPage: true, label: STEPS_LABEL, guardSql: depthGuardSql };
  return defineEndpoint(spec.name, {
    description: edgeDescription(full),
    tokens: [{ token: dashboardToken, scope: "READ" }],
    nodes: edgeNodes(full),
    params: {
      ...edgeParams(full),
      depth: p.int32().optional(CONVERSION_PATH_DEPTH).describe(`How many pages a path follows, 1 to ${CONVERSION_PATH_MAX_DEPTH}`),
    },
    output: {
      steps: t.array(t.string()),
      sessions: t.uint64(),
      bar_percent: t.float64(),
    },
  });
};

/**
 * Paths to a page - for one page, the pages each session that viewed it took before it first did,
 * grouped into identical paths, most sessions first.
 */
export const pathsToPage = pagePaths({
  name: "paths_to_page",
  description:
    "For one page (pathname, matched as the page reports write it: a trailing slash ignored, not decoded), the paths sessions took to it, most sessions first: the last pages (up to depth) before the session first viewed it, repeats collapsed, led by (entry) when the path reaches the start of the session; each path's share (percent of the sessions that viewed the page) and, with include_previous_period, the same for the period before with new and gone paths and the share's change in points. Bots are left out unless include_bots=1",
  sessionsSql: pagePathSessionsSql(PATHS_TO_PAGE_STEPS_SQL),
});

/**
 * Paths from a page - for one page, the pages each session that viewed it went on to after it last
 * did, grouped into identical paths, most sessions first.
 */
export const pathsFromPage = pagePaths({
  name: "paths_from_page",
  description:
    "For one page (pathname, matched as the page reports write it: a trailing slash ignored, not decoded), the paths sessions took on from it, most sessions first: the first pages (up to depth) after the session last viewed it, repeats collapsed, so a path never runs back through the page, ending with (exit) when the session ends within the depth; each path's share (percent of the sessions that viewed the page) and, with include_previous_period, the same for the period before with new and gone paths and the share's change in points. Bots are left out unless include_bots=1",
  sessionsSql: pagePathSessionsSql(PATHS_FROM_PAGE_STEPS_SQL),
});

export type PathsToPageParams = InferParams<typeof pathsToPage>;
export type PathsToPageOutput = InferOutputRow<typeof pathsToPage>;
export type PathsFromPageParams = InferParams<typeof pathsFromPage>;
export type PathsFromPageOutput = InferOutputRow<typeof pathsFromPage>;

/** How far back suggestions look: long enough to find a page or event seen now and then, short enough to drop ones gone for good. */
const SUGGESTION_WINDOW_DAYS = 90;
const SUGGESTIONS = 10;
const MAX_SUGGESTIONS = 50;

/** Suggestions a funnel step can take, narrowed to what was typed. */
const suggestionsHavingSql = (column: string, acceptedSql: string): string => `
        HAVING ${acceptedSql}
            {% if defined(search) %}
            AND positionCaseInsensitive(${column}, ${searchTextSql("Keep only suggestions containing this text, ignoring case")}) > 0
            {% end %}`;

const STEP_EVENT_ACCEPTED_SQL = `length(event) <= ${FUNNEL_STEP_EVENT_MAX_LENGTH} AND match(event, '^[A-Za-z0-9_.:-]+$')`;

const STEP_PATH_ACCEPTED_SQL = `startsWith(pathname, '/') AND lengthUTF8(pathname) <= ${FUNNEL_STEP_PATH_MAX_LENGTH} AND NOT match(pathname, '[%?#]')`;

const suggestionLimitSql = `LIMIT least({{ Int32(limit, ${SUGGESTIONS}, description="How many suggestions, at most ${MAX_SUGGESTIONS}") }}, ${MAX_SUGGESTIONS})`;

const suggestionParams = {
  tenant_id: tenantParam,
  domain: p.string().optional().describe("Filter by domain"),
  search: p.string().optional().describe("Keep only suggestions containing this text, ignoring case"),
  limit: p.int32().optional(SUGGESTIONS).describe(`How many suggestions, at most ${MAX_SUGGESTIONS}`),
};

/**
 * Seen page paths - the pages a site was seen on lately, each written the way a funnel step or goal
 * matches it, most sessions first, to suggest steps from.
 */
export const seenPagePaths = defineEndpoint("seen_page_paths", {
  description:
    `Page paths seen in the last ${SUGGESTION_WINDOW_DAYS} days, bots left out, each as a funnel step matches it (decoded, without a trailing slash) and only those a step can name, most sessions first`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "endpoint",
      sql: `
        SELECT
            ${pathKey("pathname")} AS pathname,
            uniqMerge(visits) AS sessions
        FROM analytics_pages_mv
        WHERE bucket >= now() - INTERVAL ${SUGGESTION_WINDOW_DAYS} DAY
            AND device != 'bot'${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}
        GROUP BY pathname${suggestionsHavingSql("pathname", STEP_PATH_ACCEPTED_SQL)}
        ORDER BY sessions DESC, pathname ASC
        ${suggestionLimitSql}
      `,
    }),
  ],
  params: suggestionParams,
  output: {
    pathname: t.string(),
    sessions: t.uint64(),
  },
});

export type SeenPagePathsParams = InferParams<typeof seenPagePaths>;
export type SeenPagePathsOutput = InferOutputRow<typeof seenPagePaths>;

/**
 * Seen event names - the events a site sent lately, page views and web vitals aside, most sessions
 * first, to suggest steps from.
 */
export const seenEventNames = defineEndpoint("seen_event_names", {
  description: `Event names sent in the last ${SUGGESTION_WINDOW_DAYS} days, page views, web vitals and bots left out, only those a funnel step can name, most sessions first`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "endpoint",
      sql: `
        SELECT
            action AS event,
            uniq(session_id) AS sessions
        FROM analytics_events
        WHERE timestamp >= now() - INTERVAL ${SUGGESTION_WINDOW_DAYS} DAY
            AND action NOT IN ('page_hit', 'web_vital')
            AND is_bot = 0${tenantScopeSql}
            {% if defined(domain) %}
            AND domain = ${domainParamSql()}
            {% end %}
        GROUP BY event${suggestionsHavingSql("event", STEP_EVENT_ACCEPTED_SQL)}
        ORDER BY sessions DESC, event ASC
        ${suggestionLimitSql}
      `,
    }),
  ],
  params: suggestionParams,
  output: {
    event: t.string(),
    sessions: t.uint64(),
  },
});

export type SeenEventNamesParams = InferParams<typeof seenEventNames>;
export type SeenEventNamesOutput = InferOutputRow<typeof seenEventNames>;

export const CONVERSION_FLOW_PAGES_PER_STEP = 6;
export const CONVERSION_FLOW_MAX_PAGES_PER_STEP = 10;
const EARLIER_STEP = "(earlier)";
const OTHER_STEP = "(other)";
const GOAL_STEP = "(goal)";
const FLOW_MARKERS_SQL = `('${ENTRY_STEP}', '${EARLIER_STEP}', '${GOAL_STEP}')`;

const PAGES_PER_STEP_RAW = `Int32(pages_per_step, ${CONVERSION_FLOW_PAGES_PER_STEP})`;
const PAGES_PER_STEP_REFUSAL = `pages_per_step must be 1 to ${CONVERSION_FLOW_MAX_PAGES_PER_STEP}`;
const pagesPerStepGuardSql = `{% if ${PAGES_PER_STEP_RAW} < 1 or ${PAGES_PER_STEP_RAW} > ${CONVERSION_FLOW_MAX_PAGES_PER_STEP} %}{{ custom_error({'error': '${PAGES_PER_STEP_REFUSAL}'}) }}{% end %}`;

/** How many steps before the goal a step of a chain sits: the goal is 0, the page before it 1, and so on. */
const chainColumnSql = (position: string): string => `toUInt8(length(chain) - ${position})`;

const flowSharePercentSql = (sessions: string): string => `round(${sessions} * 100.0 / conversions, 2)`;

/**
 * Conversion flows - the same converting sessions as conversion paths, as flows between steps for a
 * Sankey diagram: columns count back from the goal, and each column keeps its busiest pages, the rest
 * grouped into (other), so every figure a diagram shows comes from here.
 */
export const conversionFlows = defineEndpoint("conversion_flows", {
  description:
    `For one goal (goal_path, goal_event or goal_event_match), the converting sessions of conversion_paths as flows from one step to the next, for a flow diagram. A column counts steps back from the goal: (goal) is column 0, the last page before it column 1, and so on up to depth + 1. Each chain starts at (entry) when it reaches the start of the session, else at (earlier) for the pages before the depth. Each column keeps its pages_per_step busiest pages (${CONVERSION_FLOW_PAGES_PER_STEP} by default, at most ${CONVERSION_FLOW_MAX_PAGES_PER_STEP}) and groups the rest into (other), so flows into and out of a step add up to its sessions. Each row is one flow with its sessions and share of converting sessions, the sessions and share of the steps at both its ends, and the converting sessions in all; rows run from the leftmost column, most sessions first. The current period only. With page, only the journeys of sessions that viewed it in that journey's period. ${ACQUISITION_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    ...conversionPathNodes("current"),
    node({
      name: "flow_chains",
      description: "Each converting session's path in the current period as a chain of steps ending at (goal), led by (entry) or (earlier)",
      sql: `
        SELECT arrayConcat(if(steps[1] = '${ENTRY_STEP}', CAST([] AS Array(String)), ['${EARLIER_STEP}']), steps, ['${GOAL_STEP}']) AS chain
        FROM conversion_paths_of_sessions
        WHERE in_current = 1
      `,
    }),
    node({
      name: "flow_kept_pages",
      description: "The busiest pages of each column, the ones not grouped into (other)",
      sql: `
        ${pagesPerStepGuardSql}
        SELECT column, step
        FROM (
            SELECT column, step, row_number() OVER (PARTITION BY column ORDER BY sessions DESC, step ASC) AS rank
            FROM (
                SELECT ${chainColumnSql("position")} AS column, chain[position] AS step, count() AS sessions
                FROM flow_chains
                ARRAY JOIN arrayEnumerate(chain) AS position
                WHERE chain[position] NOT IN ${FLOW_MARKERS_SQL}
                GROUP BY column, step
            )
        )
        WHERE rank <= least(greatest({{ ${PAGES_PER_STEP_RAW} }}, 1), ${CONVERSION_FLOW_MAX_PAGES_PER_STEP})
      `,
    }),
    node({
      name: "flow_grouped_chains",
      description: "Each chain with the pages its column does not keep renamed (other)",
      sql: `
        WITH (SELECT groupArray((column, step)) FROM flow_kept_pages) AS kept
        SELECT arrayMap(
            position -> if(chain[position] IN ${FLOW_MARKERS_SQL} OR has(kept, (${chainColumnSql("position")}, chain[position])), chain[position], '${OTHER_STEP}'),
            arrayEnumerate(chain)
        ) AS chain
        FROM flow_chains
      `,
    }),
    node({
      name: "flow_steps",
      description: "Sessions through each step of each column",
      sql: `
        SELECT ${chainColumnSql("position")} AS column, chain[position] AS step, count() AS sessions
        FROM flow_grouped_chains
        ARRAY JOIN arrayEnumerate(chain) AS position
        GROUP BY column, step
      `,
    }),
    node({
      name: "flow_links",
      description: "Sessions from each step to the next",
      sql: `
        SELECT
            ${chainColumnSql("position")} AS from_column,
            chain[position] AS from_step,
            toUInt8(from_column - 1) AS to_column,
            chain[position + 1] AS to_step,
            count() AS sessions
        FROM flow_grouped_chains
        ARRAY JOIN arrayEnumerate(arrayPopBack(chain)) AS position
        GROUP BY from_column, from_step, to_column, to_step
      `,
    }),
    node({
      name: "endpoint",
      description: "Each flow with the steps at both its ends and every share of the converting sessions",
      sql: `
        SELECT
            links.from_column AS from_column,
            links.from_step AS from_step,
            links.to_column AS to_column,
            links.to_step AS to_step,
            links.sessions AS sessions,
            ${flowSharePercentSql("links.sessions")} AS share_percent,
            source.sessions AS from_sessions,
            ${flowSharePercentSql("source.sessions")} AS from_share_percent,
            target.sessions AS to_sessions,
            ${flowSharePercentSql("target.sessions")} AS to_share_percent,
            (SELECT count() FROM flow_chains) AS conversions
        FROM flow_links AS links
        INNER JOIN flow_steps AS source ON source.column = links.from_column AND source.step = links.from_step
        INNER JOIN flow_steps AS target ON target.column = links.to_column AND target.step = links.to_step
        ORDER BY from_column DESC, sessions DESC, from_step ASC, to_step ASC
      `,
    }),
  ],
  params: {
    ...conversionPathParams,
    pages_per_step: p
      .int32()
      .optional(CONVERSION_FLOW_PAGES_PER_STEP)
      .describe(`How many of its busiest pages each column keeps before grouping the rest into (other), 1 to ${CONVERSION_FLOW_MAX_PAGES_PER_STEP}`),
  },
  output: {
    from_column: t.uint8(),
    from_step: t.string(),
    to_column: t.uint8(),
    to_step: t.string(),
    sessions: t.uint64(),
    share_percent: t.float64(),
    from_sessions: t.uint64(),
    from_share_percent: t.float64(),
    to_sessions: t.uint64(),
    to_share_percent: t.float64(),
    conversions: t.uint64(),
  },
});

export type ConversionFlowsParams = InferParams<typeof conversionFlows>;
export type ConversionFlowsOutput = InferOutputRow<typeof conversionFlows>;
