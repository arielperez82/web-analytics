import { closedWindow, COMPARE_PARAMS, comparedWindow, isCompareChoice } from "./compare-window";
import { type ProxyDeps, proxyEndpoint } from "./endpoint-proxy";
import { hourlyRequest, zonedHour } from "./hour-window";
import { METRICS, type Trend } from "./metrics";
import { alignSeries, type SeriesRow } from "./series-comparison";

type LoadRequest = { readonly query: URLSearchParams; readonly authenticated: boolean };

type Params = Readonly<Record<string, string | undefined>>;

type Loaded = { readonly status: number; readonly body: unknown };

const OWN_PARAMS: readonly string[] = ["grain", "compare"];

const REFUSED = { status: 400, body: { error: "Invalid compare" } } as const;

const SERIES = {
  day: { endpoint: "daily_series", engagement: "daily_engagement_series", key: "date" },
  hour: { endpoint: "hourly_series", engagement: "hourly_engagement_series", key: "hour" },
} as const;

type Source = readonly (readonly [Trend, string, boolean])[];

const COUNTS: Source = METRICS.map((metric) => [metric, metric, false] as const);

const ENGAGEMENT: Source = [
  ["bounce_rate", "bounce_rate_percent", true],
  ["avg_session", "avg_session_sec", true],
];

const withoutOwn = (query: URLSearchParams): Params =>
  Object.fromEntries([...query.entries()].filter(([key]) => !OWN_PARAMS.includes(key)));

const MISSING_METRIC = { status: 502, body: { error: "The series feed is missing a metric" } } as const;

const countOf = (row: SeriesRow, field: string, nullable: boolean): SeriesRow["value"] | undefined => {
  const value = row[field];
  if (value === null) return nullable ? null : undefined;
  return typeof value === "number" || typeof value === "string" ? value : undefined;
};

const valueOf = (row: SeriesRow, field: string, nullable: boolean): SeriesRow["value"] => {
  const value = countOf(row, field, nullable);
  return value === undefined ? 0 : value;
};

const rowsOf = (body: unknown): readonly SeriesRow[] => (body as { data?: readonly SeriesRow[] }).data ?? [];

type Trends = readonly (readonly [Trend, unknown])[];

const span = (trend: unknown): number => (Array.isArray(trend) ? trend.length : 0);

const answer = (grain: "day" | "hour", counts: Trends, engagement: () => Trends): Loaded => {
  if (counts.length === 0) return MISSING_METRIC;
  const countSpan = span(counts[0][1]);
  const engagementTrends = (() => {
    try {
      return engagement().filter(([, trend]) => span(trend) === countSpan);
    } catch {
      return [];
    }
  })();
  return { status: 200, body: { grain, series: Object.fromEntries([...counts, ...engagementTrends]) } };
};

const asNumber = (value: SeriesRow["value"] | undefined): number | null =>
  value === null || value === undefined ? null : Number(value);

const pairedTrends = (source: Source, body: unknown, comparing: boolean): Trends => {
  const rows = rowsOf(body);
  return source
    .filter(([, field, nullable]) =>
      rows.every(
        (row) =>
          countOf(row, field, nullable) !== undefined && (!comparing || countOf(row, `previous_${field}`, nullable) !== undefined),
      ),
    )
    .map(([trend, field, nullable]) => [
      trend,
      rows.map((row) => ({
        label: String(row.date),
        current: asNumber(countOf(row, field, nullable)),
        previousLabel: typeof row.previous_date === "string" ? row.previous_date : null,
        previous: asNumber(countOf(row, `previous_${field}`, true)),
      })),
    ]);
};

const loadDays = async (
  { query, authenticated }: LoadRequest,
  deps: ProxyDeps,
): Promise<Loaded> => {
  const forwarded = new URLSearchParams([...query.entries()].filter(([key]) => key !== "grain"));
  const call = (name: string) => proxyEndpoint({ name, query: forwarded, authenticated }, deps);
  const [counts, engagement] = await Promise.all([call(SERIES.day.endpoint), call(SERIES.day.engagement)]);
  if (counts.status !== 200) return counts;
  const comparing = query.has("compare");
  return answer("day", pairedTrends(COUNTS, counts.body, comparing), () =>
    engagement.status === 200 ? pairedTrends(ENGAGEMENT, engagement.body, comparing) : [],
  );
};

export const loadSeries = async (
  { query, authenticated }: LoadRequest,
  deps: ProxyDeps,
): Promise<Loaded> => {
  const grain = query.get("grain") === "hour" ? "hour" : "day";
  const { endpoint, engagement, key } = SERIES.hour;
  const zone = query.get("tz") ?? "UTC";
  const choice = query.get("compare");
  if (COMPARE_PARAMS.some((key) => query.has(key)) || (choice !== null && !isCompareChoice(choice))) return REFUSED;
  if (grain === "day") return loadDays({ query, authenticated }, deps);
  const closed = closedWindow({
    window: {
      date_from: query.get("date_from") ?? undefined,
      date_to: query.get("date_to") ?? undefined,
      from_at: query.get("from_at") ?? undefined,
      to_at: query.get("to_at") ?? undefined,
    },
    now: (deps.now ?? (() => new Date()))(),
  });
  const range = { ...withoutOwn(query), ...(closed.to_at === undefined ? {} : { to_at: closed.to_at }) };
  const compared =
    choice === null || !isCompareChoice(choice) ? undefined : comparedWindow({ compare: choice, window: closed, zone });
  if (choice !== null && compared === undefined) return REFUSED;
  const comparison =
    compared === undefined
      ? undefined
      : "compare_from_at" in compared
        ? { ...range, from_at: compared.compare_from_at, to_at: compared.compare_to_at }
        : { ...range, date_from: compared.compare_from, date_to: compared.compare_to };

  const call = (name: string, params: Params) =>
    proxyEndpoint(
      {
        name,
        query: new URLSearchParams(
          Object.entries(hourlyRequest(params)).flatMap(([field, value]) =>
            value === undefined ? [] : [[field, value] as [string, string]],
          ),
        ),
        authenticated,
      },
      deps,
    );
  const both = (name: string) => Promise.all([call(name, range), comparison ? call(name, comparison) : undefined]);

  const [[current, previous], [currentEngagement, previousEngagement]] = await Promise.all([
    both(endpoint),
    both(engagement),
  ]);
  const failed = [current, previous].find((result) => result !== undefined && result.status !== 200);
  if (failed) return failed;

  const labelled = (rows: readonly SeriesRow[]): readonly SeriesRow[] =>
    rows.map((row) => ({ ...row, hour: zonedHour(String(row.hour), zone) }));

  const trendsOf = (
    source: Source,
    answers: readonly [Loaded, Loaded | undefined],
  ): Trends => {
    const [now, before] = answers;
    const currentRows = labelled(rowsOf(now.body));
    const previousRows = before ? labelled(rowsOf(before.body)) : undefined;
    return source
      .filter(([, field, nullable]) =>
        [...currentRows, ...(previousRows ?? [])].every((row) => countOf(row, field, nullable) !== undefined),
      )
      .map(([trend, field, nullable]) => [
        trend,
        alignSeries({
          key,
          current: currentRows.map((row) => ({ ...row, value: valueOf(row, field, nullable) })),
          previous: previousRows?.map((row) => ({ ...row, value: valueOf(row, field, nullable) })),
        }),
      ]);
  };

  const readable = [currentEngagement, previousEngagement].every((result) => result === undefined || result.status === 200);
  return answer("hour", trendsOf(COUNTS, [current, previous]), () =>
    readable ? trendsOf(ENGAGEMENT, [currentEngagement, previousEngagement]) : [],
  );
};
