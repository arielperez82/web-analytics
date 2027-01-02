import { COMPARE_PARAMS, isCompareChoice } from "./compare-window";
import { type ProxyDeps, proxyEndpoint } from "./endpoint-proxy";
import { METRICS, type Trend } from "./metrics";

type LoadRequest = { readonly query: URLSearchParams; readonly authenticated: boolean };

export type SeriesDeps = ProxyDeps & { readonly now: () => Date };

type Loaded = { readonly status: number; readonly body: unknown };

type Row = Readonly<Record<string, unknown>>;

type Value = number | string | null;

const REFUSED = { status: 400, body: { error: "Invalid compare" } } as const;

const MISSING_METRIC = { status: 502, body: { error: "The series feed is missing a metric" } } as const;

const SERIES = {
  day: { endpoint: "daily_series", engagement: "daily_engagement_series", label: "date", previousLabel: "previous_date" },
  hour: { endpoint: "hourly_series", engagement: "hourly_engagement_series", label: "label", previousLabel: "previous_label" },
} as const;

type Grain = keyof typeof SERIES;

type Source = readonly (readonly [Trend, string])[];

const COUNTS: Source = METRICS.map((metric) => [metric, metric] as const);

const ENGAGEMENT: Source = [
  ["bounce_rate", "bounce_rate_percent"],
  ["avg_session", "avg_session_sec"],
];

/** A page in context also has an exit rate, an entry rate and a landing share; without one the pipe's columns are empty, so they are not trends. */
const PAGE_ENGAGEMENT: Source = [
  ...ENGAGEMENT,
  ["exit_rate", "exit_rate_percent"],
  ["entry_rate", "entry_rate_percent"],
  ["landing_share", "landing_share_percent"],
];

type Trends = readonly (readonly [Trend, unknown])[];

const MALFORMED = { status: 502, body: { error: "The series feed is malformed" } } as const;

const isNumeric = (value: unknown): value is Value =>
  value === null ||
  (typeof value === "number" && Number.isFinite(value)) ||
  (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)));

const valueOf = (row: Row, field: string): Value | undefined => {
  const value = row[field];
  return isNumeric(value) ? value : undefined;
};

const asNumber = (value: Value | undefined): number | null =>
  value === null || value === undefined ? null : Number(value);

const labelOf = (row: Row, field: string): string | null => {
  const value = row[field];
  return typeof value === "string" ? value : null;
};

const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);

const rowsOf = (body: unknown): readonly Row[] | undefined => {
  const data: unknown = isRow(body) ? body.data : undefined;
  return Array.isArray(data) && data.every(isRow) ? data : undefined;
};

const isLabelled = (row: Row, grain: Grain, comparing: boolean): boolean => {
  const { label, previousLabel } = SERIES[grain];
  const previous = row[previousLabel];
  return typeof row[label] === "string" && (!comparing || previous === null || typeof previous === "string");
};

const span = (trend: unknown): number => (Array.isArray(trend) ? trend.length : 0);

/** The trends a feed holds, each metric that every row can give; none at all when the feed is not rows of labelled records. */
const pairedTrends = ({
  source,
  body,
  grain,
  comparing,
}: {
  readonly source: Source;
  readonly body: unknown;
  readonly grain: Grain;
  readonly comparing: boolean;
}): Trends | undefined => {
  const rows = rowsOf(body);
  if (rows === undefined || !rows.every((row) => isLabelled(row, grain, comparing))) return undefined;
  const { label, previousLabel } = SERIES[grain];
  return source
    .filter(([, field]) =>
      rows.every(
        (row) => valueOf(row, field) !== undefined && (!comparing || valueOf(row, `previous_${field}`) !== undefined),
      ),
    )
    .map(([trend, field]) => [
      trend,
      rows.map((row) => ({
        label: String(row[label]),
        current: asNumber(valueOf(row, field)),
        previousLabel: labelOf(row, previousLabel),
        previous: asNumber(valueOf(row, `previous_${field}`)),
      })),
    ]);
};

const isOpen = (query: URLSearchParams): boolean => query.has("from_at") && !query.has("to_at") && !query.has("as_of");

const instantOf = (moment: Date): string => moment.toISOString().replace(/\.\d{3}Z$/, "Z");

/** The counts and the engagement are two calls; an open window gets one instant as now so both close it on the same hour. */
const sharedNow = (query: URLSearchParams, now: () => Date): URLSearchParams =>
  isOpen(query) ? new URLSearchParams([...query, ["as_of", instantOf(now())]]) : query;

export const loadSeries = async ({ query, authenticated }: LoadRequest, deps: SeriesDeps): Promise<Loaded> => {
  const grain: Grain = query.get("grain") === "hour" ? "hour" : "day";
  const choice = query.get("compare");
  if (COMPARE_PARAMS.some((key) => query.has(key)) || (choice !== null && !isCompareChoice(choice))) return REFUSED;

  const forwarded = sharedNow(new URLSearchParams([...query.entries()].filter(([key]) => key !== "grain")), deps.now);
  const call = (name: string) => proxyEndpoint({ name, query: forwarded, authenticated }, deps);
  const { endpoint, engagement } = SERIES[grain];
  const [counts, engaged] = await Promise.all([call(endpoint), call(engagement)]);
  if (counts.status !== 200) return counts;

  const comparing = choice !== null;
  const countTrends = pairedTrends({ source: COUNTS, body: counts.body, grain, comparing });
  if (countTrends === undefined) return MALFORMED;
  const [firstTrend] = countTrends;
  if (firstTrend === undefined) return MISSING_METRIC;
  const countSpan = span(firstTrend[1]);
  const engagementTrends = (
    (engaged.status === 200
      ? pairedTrends({ source: query.has("page") ? PAGE_ENGAGEMENT : ENGAGEMENT, body: engaged.body, grain, comparing })
      : undefined) ?? []
  ).filter(([, trend]) => span(trend) === countSpan);

  return { status: 200, body: { grain, series: Object.fromEntries([...countTrends, ...engagementTrends]) } };
};
