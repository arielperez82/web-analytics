import { defineEndpoint, node, p, t, type InferOutputRow, type InferParams } from "@tinybirdco/sdk";
import { crossFilterParams } from "./cross-filters";
import { pageLimitSql } from "./paging";
import { sessionFilterParams } from "./session-filters";
import { tzParam, tzSql } from "./time-zone";
import { tenantParam } from "./tenant";
import { dashboardToken } from "./tokens";
import { windowParams } from "./window";
import {
  COMPARING,
  comparisonParams,
  currentRangeSql,
  MIN_MEASUREMENTS_SQL,
  previousWindowRangeSql,
  vitalsCompareWindowNode,
  vitalsScopeSql,
} from "./web-vitals";

type Curve = { readonly p10: number; readonly median: number };

type Scored = {
  readonly weight: number;
  readonly mobile: Curve;
  readonly desktop: Curve;
  readonly good: number;
  readonly poor: number;
};

/**
 * Lighthouse (github.com/GoogleChrome/lighthouse, main at 76bc6c9ba2207c22c450b04111b1402489150fe2, read 2026-12-10):
 * - LCP, FCP: core/audits/metrics/largest-contentful-paint.js and first-contentful-paint.js, scoring options for mobile and desktop.
 * - CLS: core/audits/metrics/cumulative-layout-shift.js, p10 0.1 and median 0.25 for both form factors.
 * - INP: core/audits/metrics/interaction-to-next-paint.js defaultOptions, p10 200 and median 500 (Lighthouse gives INP weight 0 in
 *   core/config/default-config.js; the weight here is Total Blocking Time's 30, a decision of this project).
 * - Weights of the other metrics: core/config/default-config.js (FCP 10, LCP 25, CLS 25; Total Blocking Time 30 and Speed Index 10 are not collected).
 * - TTFB: Lighthouse does not score it. 800 and 1800 are web.dev's good and poor thresholds (web.dev/articles/ttfb), standing in for p10 and
 *   median; the weight 10 is Speed Index's. A stand-in, not a Lighthouse value.
 * - The curve itself: shared/statistics.js getLogNormalScore.
 */
export const SCORED_METRICS: Readonly<Record<string, Scored>> = {
  INP: { weight: 30, mobile: { p10: 200, median: 500 }, desktop: { p10: 200, median: 500 }, good: 200, poor: 500 },
  LCP: { weight: 25, mobile: { p10: 2500, median: 4000 }, desktop: { p10: 1200, median: 2400 }, good: 2500, poor: 4000 },
  CLS: { weight: 25, mobile: { p10: 0.1, median: 0.25 }, desktop: { p10: 0.1, median: 0.25 }, good: 0.1, poor: 0.25 },
  FCP: { weight: 10, mobile: { p10: 1800, median: 3000 }, desktop: { p10: 934, median: 1600 }, good: 1800, poor: 3000 },
  TTFB: { weight: 10, mobile: { p10: 800, median: 1800 }, desktop: { p10: 800, median: 1800 }, good: 800, poor: 1800 },
};

export const MIN_WEIGHT_COVERED = 60;

export const GOOD_FROM = 90;

export const NEEDS_IMPROVEMENT_FROM = 50;

export const SCORE_NOTE = `Real Experience Score: each metric's p75 over the window is scored 0 to 100 with Lighthouse's log-normal curve (90 at the p10 control point, 50 at the median), separately for mobile and desktop visitors (mobile is an iPhone, iPad or Android user agent, everything else is desktop), then the metrics are combined by weight (INP 30, LCP 25, CLS 25, FCP 10, TTFB 10), renormalised over the metrics that were measured. With less than ${String(MIN_WEIGHT_COVERED)} of the 100 weight measured the score is null; weight_covered and missing_metrics say what was measured. The all rows mix the two device classes per metric, weighted by that metric's measurements in each. Bands: ${String(GOOD_FROM)} and up good, ${String(NEEDS_IMPROVEMENT_FROM)} to ${String(GOOD_FROM - 1)} needs_improvement, below poor. Control points: Lighthouse (github.com/GoogleChrome/lighthouse at 76bc6c9ba2207c22c450b04111b1402489150fe2) for LCP, FCP, CLS and INP; TTFB's 800 and 1800 are web.dev's thresholds standing in for p10 and median (unverified as a scoring curve). The good, needs_improvement and poor split uses the Core Web Vitals thresholds.`;

const METRIC_NAMES = Object.keys(SCORED_METRICS);

const byMetricSql = (value: (scored: Scored) => number): string =>
  `multiIf(${Object.entries(SCORED_METRICS)
    .map(([name, scored]) => `metric_name = '${name}', ${String(value(scored))}`)
    .join(", ")}, 0)`;

const curveSql = (point: keyof Curve): string =>
  `multiIf(${Object.entries(SCORED_METRICS)
    .flatMap(([name, scored]) =>
      (["mobile", "desktop"] as const).map(
        (factor) => `metric_name = '${name}' AND form_factor = '${factor}', ${String(scored[factor][point])}`,
      ),
    )
    .join(", ")}, 1)`;

const logNormalScoreSql = (value: string): string =>
  `if(${value} <= 0, 1., least(1., greatest(0., (1 - erf(log(${value} / ${curveSql("median")}) * 0.9061938024368232 / -log(${curveSql("p10")} / ${curveSql("median")}))) / 2)))`;

const FORM_FACTOR_SQL = `if(startsWith(device, 'mobile'), 'mobile', 'desktop')`;

const METRIC_LIST_SQL = `[${METRIC_NAMES.map((name) => `'${name}'`).join(", ")}]`;

const scanRangeSql = `{% if ${COMPARING} %} (${currentRangeSql}) OR (${previousWindowRangeSql}) {% else %} ${currentRangeSql} {% end %}`;

const inPreviousSql = `{% if ${COMPARING} %} (${previousWindowRangeSql}) {% else %} 0 {% end %}`;

const measuredSplitSql = (inWindow: string) => `
            countIf(${inWindow}) AS n_${inWindow.replace("in_", "")},
            quantileIf(0.75)(value, ${inWindow}) AS p75_${inWindow.replace("in_", "")}`;

const scoreInputNodes = () => [
  vitalsCompareWindowNode(),
  node({
    name: "scoped_values",
    description: "The vitals in scope over the current window and, when comparing, the one before it",
    sql: `
        SELECT
            metric_name,
            value,
            ${FORM_FACTOR_SQL} AS form_factor,
            (${currentRangeSql}) AS in_current,
            (${inPreviousSql}) AS in_previous
        FROM web_vitals_events
        WHERE (${scanRangeSql})
${vitalsScopeSql(scanRangeSql)}
      `,
  }),
  node({
    name: "classes",
    description: "p75, count and the good and poor counts of each metric for each device class, in both windows",
    sql: `
        SELECT
            metric_name,
            form_factor,${measuredSplitSql("in_current")},
            countIf(in_current AND value <= ${byMetricSql((scored) => scored.good)}) AS good_current,
            countIf(in_current AND value > ${byMetricSql((scored) => scored.poor)}) AS poor_current,${measuredSplitSql("in_previous")}
        FROM scoped_values
        GROUP BY metric_name, form_factor
        HAVING n_current > 0 OR n_previous > 0
      `,
  }),
  node({
    name: "scored_classes",
    description: "Each metric's score for each device class, on that class's curve",
    sql: `
        SELECT
            metric_name,
            form_factor,
            n_current,
            p75_current,
            good_current,
            poor_current,
            n_previous,
            p75_previous,
            if(n_current > 0, ${logNormalScoreSql("p75_current")}, NULL) AS score_current,
            if(n_previous > 0, ${logNormalScoreSql("p75_previous")}, NULL) AS score_previous
        FROM classes
      `,
  }),
  node({
    name: "mixed_scores",
    description: "Each metric's score over both device classes: the class scores weighted by the class's measurements of that metric",
    sql: `
        SELECT
            metric_name,
            if(sum(n_current) > 0, sumIf(score_current * n_current, n_current > 0) / sum(n_current), NULL) AS score_current,
            if(sum(n_previous) > 0, sumIf(score_previous * n_previous, n_previous > 0) / sum(n_previous), NULL) AS score_previous
        FROM scored_classes
        GROUP BY metric_name
      `,
  }),
  node({
    name: "all_classes",
    description: "p75, count and the good and poor counts of each metric over every device class",
    sql: `
        SELECT
            metric_name,${measuredSplitSql("in_current")},
            countIf(in_current AND value <= ${byMetricSql((scored) => scored.good)}) AS good_current,
            countIf(in_current AND value > ${byMetricSql((scored) => scored.poor)}) AS poor_current,${measuredSplitSql("in_previous")}
        FROM scoped_values
        GROUP BY metric_name
        HAVING n_current > 0 OR n_previous > 0
      `,
  }),
  node({
    name: "scored_metrics",
    description: "Every metric of every device class, and of all of them together",
    sql: `
        SELECT
            form_factor,
            metric_name,
            toUInt8(${byMetricSql((scored) => scored.weight)}) AS weight,
            n_current,
            p75_current,
            good_current,
            poor_current,
            score_current,
            n_previous,
            p75_previous,
            score_previous
        FROM scored_classes
        UNION ALL
        SELECT
            'all' AS form_factor,
            metric_name,
            toUInt8(${byMetricSql((scored) => scored.weight)}) AS weight,
            n_current,
            p75_current,
            good_current,
            poor_current,
            mixed_scores.score_current AS score_current,
            n_previous,
            p75_previous,
            mixed_scores.score_previous AS score_previous
        FROM all_classes
        INNER JOIN mixed_scores ON all_classes.metric_name = mixed_scores.metric_name
      `,
  }),
];

const scoreParams = {
  ...crossFilterParams,
  ...sessionFilterParams,
  ...tzParam,
  ...windowParams,
  days: p.int32().optional(1).describe("Number of days to analyze"),
  date_from: p.date().optional().describe("Start date; with date_to it replaces days"),
  date_to: p.date().optional().describe("End date; with date_from it replaces days"),
  tenant_id: tenantParam,
  domain: p.string().optional().describe("Domain to filter"),
  ...comparisonParams,
};

const nullable = (type: string): string => `CAST(NULL AS Nullable(${type}))`;

const bandWordSql = (score: string): string =>
  `multiIf(${score} >= ${String(GOOD_FROM)}, 'good', ${score} >= ${String(NEEDS_IMPROVEMENT_FROM)}, 'needs_improvement', 'poor')`;

const bandSql = (score: string): string => `if(isNull(${score}), ${nullable("String")}, ${bandWordSql(score)})`;

const coveredScoreSql = (exact: string, covered: string): string =>
  `if(${covered} >= ${String(MIN_WEIGHT_COVERED)}, toUInt8(round(${exact} * 100)), NULL)`;

const percentSql = (count: string, total: string): string => `round(${count} * 100.0 / ${total}, 1)`;

export const webVitalsScoreMetrics = defineEndpoint("web_vitals_score_metrics", {
  description: `Each web vital's p75, score, weight and good / needs_improvement / poor split, for mobile, desktop and all visitors. With include_previous_period=true also previous_p75, p75_change, p75_change_percent, previous_score and score_change; all null when the metric was not measured then. ${SCORE_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    ...scoreInputNodes(),
    node({
      name: "endpoint",
      sql: `
        SELECT
            form_factor,
            metric_name,
            weight,
            if(metric_name = 'CLS', 'score', 'ms') AS units,
            n_current AS measurements,
            round(p75_current, 4) AS p75,
            toUInt8(round(score_current * 100)) AS score,
            ${bandWordSql("score")} AS band,
            ${percentSql("good_current", "n_current")} AS good_percent,
            round(100.0 - ${percentSql("good_current", "n_current")} - ${percentSql("poor_current", "n_current")}, 1) AS needs_improvement_percent,
            ${percentSql("poor_current", "n_current")} AS poor_percent,
            if(n_previous > 0, round(p75_previous, 4), NULL) AS previous_p75,
            if(n_previous > 0, round(round(p75_current, 4) - round(p75_previous, 4), 4), NULL) AS p75_change,
            if(n_previous > 0 AND p75_previous != 0, round((p75_current - p75_previous) * 100.0 / p75_previous, 2), NULL) AS p75_change_percent,
            if(n_previous > 0, toUInt8(round(score_previous * 100)), NULL) AS previous_score,
            if(n_previous > 0, toInt16(round(score_current * 100)) - toInt16(round(score_previous * 100)), NULL) AS score_change
        FROM scored_metrics
        WHERE n_current > 0
        ORDER BY form_factor ASC, weight DESC, metric_name ASC
      `,
    }),
  ],
  params: scoreParams,
  output: {
    form_factor: t.string(),
    metric_name: t.string(),
    weight: t.uint8(),
    units: t.string(),
    measurements: t.uint64(),
    p75: t.float64(),
    score: t.uint8(),
    band: t.string(),
    good_percent: t.float64(),
    needs_improvement_percent: t.float64(),
    poor_percent: t.float64(),
    previous_p75: t.float64().nullable(),
    p75_change: t.float64().nullable(),
    p75_change_percent: t.float64().nullable(),
    previous_score: t.uint8().nullable(),
    score_change: t.int16().nullable(),
  },
});

export type WebVitalsScoreMetricsParams = InferParams<typeof webVitalsScoreMetrics>;
export type WebVitalsScoreMetricsOutput = InferOutputRow<typeof webVitalsScoreMetrics>;

export const webVitalsScore = defineEndpoint("web_vitals_score", {
  description: `The Real Experience Score (0 to 100) from real visitors' web vitals: one row for all visitors and one each for mobile and desktop visitors that have measurements. With include_previous_period=true also previous_score and score_change in points; null when either window has no score. Always answers an all row, with a null score and every metric in missing_metrics when nothing was measured. ${SCORE_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    ...scoreInputNodes(),
    node({
      name: "coverage",
      description: "The weight measured and the weighted mean of the measured metrics' scores, for each device class and for all, in both windows",
      sql: `
        SELECT
            form_factor,
            sumIf(weight, n_current > 0) AS weight_covered,
            sumIf(weight * score_current, n_current > 0) / greatest(weight_covered, 1) AS exact_current,
            groupArrayIf(metric_name, n_current > 0) AS measured,
            sum(n_current) AS measurements,
            sumIf(weight, n_previous > 0) AS weight_covered_previous,
            sumIf(weight * score_previous, n_previous > 0) / greatest(weight_covered_previous, 1) AS exact_previous
        FROM scored_metrics
        GROUP BY form_factor
        HAVING measurements > 0
      `,
    }),
    node({
      name: "scored",
      sql: `
        SELECT
            form_factor,
            ${coveredScoreSql("exact_current", "weight_covered")} AS score,
            ${coveredScoreSql("exact_previous", "weight_covered_previous")} AS previous_score,
            toUInt16(weight_covered) AS weight_covered,
            arrayFilter(metric -> NOT has(measured, metric), ${METRIC_LIST_SQL}) AS missing_metrics,
            measurements
        FROM coverage
      `,
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            form_factor,
            score,
            ${bandSql("score")} AS band,
            previous_score,
            if(isNotNull(score) AND isNotNull(previous_score), toInt16(score) - toInt16(previous_score), NULL) AS score_change,
            weight_covered,
            missing_metrics,
            measurements
        FROM scored
        UNION ALL
        SELECT
            'all' AS form_factor,
            ${nullable("UInt8")} AS score,
            ${nullable("String")} AS band,
            ${nullable("UInt8")} AS previous_score,
            ${nullable("Int16")} AS score_change,
            toUInt16(0) AS weight_covered,
            ${METRIC_LIST_SQL} AS missing_metrics,
            toUInt64(0) AS measurements
        WHERE (SELECT count() FROM scored) = 0
        ORDER BY form_factor ASC
      `,
    }),
  ],
  params: scoreParams,
  output: {
    form_factor: t.string(),
    score: t.uint8().nullable(),
    band: t.string().nullable(),
    previous_score: t.uint8().nullable(),
    score_change: t.int16().nullable(),
    weight_covered: t.uint16(),
    missing_metrics: t.array(t.string()),
    measurements: t.uint64(),
  },
});

export type WebVitalsScoreParams = InferParams<typeof webVitalsScore>;
export type WebVitalsScoreOutput = InferOutputRow<typeof webVitalsScore>;

const DIMENSIONS = ["route", "page", "device", "browser", "country"] as const;

const dimensionGuardSql = `{% if defined(dimension) and dimension not in ${JSON.stringify(DIMENSIONS).replaceAll('"', "'")} %} {{ custom_error({'error': 'dimension must be one of ${DIMENSIONS.join(", ")}'}) }} {% end %}`;

const dimensionSql = `{% if defined(dimension) and dimension == 'page' %} pathname
            {% elif defined(dimension) and dimension == 'device' %} device
            {% elif defined(dimension) and dimension == 'browser' %} browser
            {% elif defined(dimension) and dimension == 'country' %} location
            {% else %} route {% end %}`;

const labelledScoreNodes = ({ labelSql, guardSql = "" }: { readonly labelSql: string; readonly guardSql?: string }) => [
  vitalsCompareWindowNode(),
  node({
    name: "scoped_values",
    sql: `
        ${guardSql}
        SELECT
            metric_name,
            value,
            ${FORM_FACTOR_SQL} AS form_factor,
            ${labelSql} AS label
        FROM web_vitals_events
        WHERE ${currentRangeSql}
${vitalsScopeSql(currentRangeSql)}
      `,
  }),
  node({
    name: "scored_classes",
    description: "Each metric of each label and device class on that class's curve, kept when the label has enough measurements of the metric",
    sql: `
        SELECT
            label,
            metric_name,
            form_factor,
            n,
            ${logNormalScoreSql("p75")} AS score
        FROM (
            SELECT
                label,
                metric_name,
                form_factor,
                count() AS n,
                quantile(0.75)(value) AS p75,
                sum(count()) OVER (PARTITION BY label, metric_name) AS metric_n
            FROM scoped_values
            WHERE label != ''
            GROUP BY label, metric_name, form_factor
        )
        WHERE metric_n >= ${MIN_MEASUREMENTS_SQL}
      `,
  }),
  node({
    name: "metric_scores",
    sql: `
        SELECT
            label,
            metric_name,
            toUInt8(${byMetricSql((scored) => scored.weight)}) AS weight,
            sum(score * n) / sum(n) AS score,
            sum(n) AS metric_measurements
        FROM scored_classes
        GROUP BY label, metric_name
      `,
  }),
  node({
    name: "coverage",
    sql: `
        SELECT
            label,
            sum(weight) AS weight_covered,
            sum(weight * score) / weight_covered AS exact,
            groupArray(metric_name) AS measured,
            sum(metric_measurements) AS measurements
        FROM metric_scores
        GROUP BY label
      `,
  }),
];

const labelledScoreSql = `
        SELECT
            label,
            ${coveredScoreSql("exact", "weight_covered")} AS score,
            ${bandSql("score")} AS band,
            toUInt16(weight_covered) AS weight_covered,
            arrayFilter(metric -> NOT has(measured, metric), ${METRIC_LIST_SQL}) AS missing_metrics,
            measurements
        FROM coverage`;

const labelledOutput = {
  label: t.string(),
  score: t.uint8().nullable(),
  band: t.string().nullable(),
  weight_covered: t.uint16(),
  missing_metrics: t.array(t.string()),
  measurements: t.uint64(),
};

export const webVitalsScoreBreakdown = defineEndpoint("web_vitals_score_breakdown", {
  description: `The Real Experience Score of each route, page, device, browser or country (dimension), worst first (sort_order=desc for best first). A metric counts for a row only with at least min_measurements measurements of it in the row, so a row can be left out, or listed last with a null score when too little of the weight was measured. measurements counts the vital measurements of the metrics that counted. ${SCORE_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    ...labelledScoreNodes({ labelSql: dimensionSql, guardSql: dimensionGuardSql }),
    node({
      name: "endpoint",
      sql: `${labelledScoreSql}
        ORDER BY
            isNull(score) ASC,
            {% if defined(sort_order) and sort_order == 'desc' %} score DESC {% else %} score ASC {% end %},
            measurements DESC,
            label ASC
        ${pageLimitSql(10)}
      `,
    }),
  ],
  params: {
    ...crossFilterParams,
    ...sessionFilterParams,
    ...tzParam,
    ...windowParams,
    days: p.int32().optional(1).describe("Number of days to analyze"),
    date_from: p.date().optional().describe("Start date; with date_to it replaces days"),
    date_to: p.date().optional().describe("End date; with date_from it replaces days"),
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Domain to filter"),
    dimension: p.string().optional().describe(`What to break the score down by: ${DIMENSIONS.join(", ")}; route when missing`),
    min_measurements: p.int32().optional(3).describe("Fewest measurements of a metric for it to count in a row"),
    sort_order: p.string().optional().describe("'asc' for worst first (default), 'desc' for best first"),
    skip: p.int32().optional(0).describe("Skip for pagination"),
    limit: p.int32().optional(10).describe("Limit for pagination"),
  },
  output: labelledOutput,
});

export type WebVitalsScoreBreakdownParams = InferParams<typeof webVitalsScoreBreakdown>;
export type WebVitalsScoreBreakdownOutput = InferOutputRow<typeof webVitalsScoreBreakdown>;

const bucketSql = `{% if defined(grain) and grain == 'hour' %} formatDateTime(toStartOfHour(timestamp, ${tzSql}), '%Y-%m-%d %H:00:00', ${tzSql})
            {% else %} toString(toDate(timestamp, ${tzSql})) {% end %}`;

export const webVitalsScoreSeries = defineEndpoint("web_vitals_score_series", {
  description: `The Real Experience Score of each day (grain=day, default) or hour (grain=hour), oldest first, labelled YYYY-MM-DD or YYYY-MM-DD HH:00:00 in tz. Buckets without any counted metric are not listed; a listed bucket with too little of the weight has a null score. A metric counts in a bucket only with at least min_measurements measurements of it there. ${SCORE_NOTE}`,
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    ...labelledScoreNodes({ labelSql: bucketSql }),
    node({
      name: "endpoint",
      sql: `${labelledScoreSql}
        ORDER BY label ASC
      `,
    }),
  ],
  params: {
    ...crossFilterParams,
    ...sessionFilterParams,
    ...tzParam,
    ...windowParams,
    days: p.int32().optional(1).describe("Number of days to analyze"),
    date_from: p.date().optional().describe("Start date; with date_to it replaces days"),
    date_to: p.date().optional().describe("End date; with date_from it replaces days"),
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Domain to filter"),
    grain: p.string().optional().describe("'day' (default) or 'hour'"),
    min_measurements: p.int32().optional(3).describe("Fewest measurements of a metric for it to count in a bucket"),
  },
  output: labelledOutput,
});

export type WebVitalsScoreSeriesParams = InferParams<typeof webVitalsScoreSeries>;
export type WebVitalsScoreSeriesOutput = InferOutputRow<typeof webVitalsScoreSeries>;
