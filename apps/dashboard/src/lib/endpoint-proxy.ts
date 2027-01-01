import { COMPARE_PARAMS, isCompareChoice, isDay, isValidInstant } from "./compare-window";
import { isPathDepth, MAX_FLOW_PAGES_PER_STEP, MAX_PATH_DEPTH } from "./conversion-paths";
import { eventMatchParam, parseEventMatchParam } from "./event-match";
import { funnelStepsParam, parseFunnelSteps } from "./funnel-steps";
import { isDenominator, isValidGoalEvent, isValidGoalPath } from "./goals";
import { isMissingReport, MISSING_REPORT, unsupportedFilterAnswer } from "./older-workspace";
import { type FilterLookup, hasChosenFilters, unsupportedFilters } from "./report-filters";
import { isValidTimeZone } from "./time-zone";

export const ALLOWED_ENDPOINTS: readonly string[] = [
  "current_visitors",
  "domains",
  "tenants",
  "visitor_counts",
  "engagement",
  "daily_series",
  "hourly_series",
  "daily_engagement_series",
  "hourly_engagement_series",
  "trend",
  "top_pages",
  "top_sources",
  "channels",
  "campaigns",
  "entry_pages",
  "exit_pages",
  "next_pages",
  "previous_pages",
  "paths_to_page",
  "paths_from_page",
  "funnel",
  "conversion_paths",
  "seen_page_paths",
  "seen_event_names",
  "conversion_flows",
  "conversions",
  "conversion_summary",
  "top_locations",
  "top_devices",
  "top_browsers",
  "web_vitals_current",
  "web_vitals_distribution",
  "web_vitals_routes",
  "web_vitals_timeseries",
  "web_vitals_score",
  "web_vitals_score_metrics",
  "web_vitals_score_breakdown",
  "web_vitals_score_series",
];

const UNPINNED_ONLY: readonly string[] = ["tenants"];

const FORWARDED_PARAMS: readonly string[] = [
  "date_from",
  "date_to",
  "from_date",
  "to_date",
  "tenant_id",
  "domain",
  "days",
  "route",
  "analysis_type",
  "sort_order",
  "limit",
  "skip",
  "include_previous_period",
  "dimensions",
  "search",
  "location",
  "device",
  "browser",
  "source",
  "channel",
  "campaign",
  "include_bots",
  "goal_path",
  "goal_event",
  "goal_event_match",
  "goal_denominator",
  "tz",
  "from_at",
  "bucket_hours",
  "to_at",
  "as_of",
  "compare_from",
  "compare_to",
  "compare_from_at",
  "compare_to_at",
  "compare",
  "pathname",
  "page",
  "steps",
  "depth",
  "pages_per_step",
  "dimension",
  "grain",
  "min_measurements",
];

export type ProxyDeps = {
  readonly tinybird: { readonly host: string; readonly token: string };
  readonly tenantId?: string;
  readonly filtersOf: FilterLookup;
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
};

type ProxyRequest = {
  readonly name: string;
  readonly query: URLSearchParams;
  readonly authenticated: boolean;
};

type ProxyResult = { readonly status: number; readonly body: unknown };

const forwardedQuery = (
  query: URLSearchParams,
  tenantId: string | undefined,
): string =>
  new URLSearchParams([
    ...(tenantId ? [["tenant_id", tenantId] as [string, string]] : []),
    ...FORWARDED_PARAMS.filter(
      (key) => query.has(key) && !(tenantId && key === "tenant_id"),
    ).map((key) => [key, query.get(key) ?? ""] as [string, string]),
  ]).toString();

type Checked = { readonly query: URLSearchParams } | { readonly error: string };

const refused = (error: string): Checked => ({ error });

const withParam = (query: URLSearchParams, key: string, value: string): URLSearchParams =>
  new URLSearchParams([...[...query].filter(([name]) => name !== key), [key, value]]);

const optional = (query: URLSearchParams, key: string): string | undefined => query.get(key) ?? undefined;

const legacyCompareGuard = (query: URLSearchParams): Checked | undefined =>
  COMPARE_PARAMS.some((key) => query.has(key)) ? refused("Comparison dates are worked out by the server; send compare") : undefined;

const missingChoiceGuard = (query: URLSearchParams): Checked | undefined =>
  query.get("include_previous_period") === "true" ? refused("include_previous_period needs compare") : undefined;

const comparedQuery = (query: URLSearchParams): Checked => {
  const legacy = legacyCompareGuard(query);
  if (legacy !== undefined) return legacy;
  const choice = query.get("compare");
  if (choice === null) return missingChoiceGuard(query) ?? { query };
  return isCompareChoice(choice) ? { query } : refused("Invalid compare");
};

export const MAX_LIMIT = 1000;
export const MAX_SEARCH_LENGTH = 200;
export const MAX_PATHNAME_LENGTH = 1000;
const MAX_FILTER_LENGTH = 1000;
const ACQUISITION_FILTERS = ["source", "channel", "campaign"] as const;
const MAX_SKIP_DIGITS = 7;

const isWholeNumber = (value: string, digits: number): boolean => new RegExp(`^\\d{1,${String(digits)}}$`).test(value);

const pagingError = (query: URLSearchParams): string | undefined => {
  const limit = query.get("limit");
  if (limit !== null && !(isWholeNumber(limit, 4) && Number(limit) >= 1 && Number(limit) <= MAX_LIMIT)) return "Invalid limit";
  const skip = query.get("skip");
  if (skip !== null && !isWholeNumber(skip, MAX_SKIP_DIGITS)) return "Invalid skip";
  const search = query.get("search");
  if (search !== null && search.length > MAX_SEARCH_LENGTH) return "Invalid search";
  const pathname = query.get("pathname");
  if (pathname !== null && pathname.length > MAX_PATHNAME_LENGTH) return "Invalid pathname";
  const page = query.get("page");
  if (page !== null && !(page.startsWith("/") && page.length <= MAX_PATHNAME_LENGTH)) return "Invalid page";
  const malformedFilter = ACQUISITION_FILTERS.find((key) => {
    const value = query.get(key);
    return value !== null && (value === "" || value.length > MAX_FILTER_LENGTH);
  });
  if (malformedFilter !== undefined) return `Invalid ${malformedFilter}`;
  const depth = query.get("depth");
  if (depth !== null && !isPathDepth(depth)) return "Invalid depth";
  const pagesPerStep = query.get("pages_per_step");
  if (pagesPerStep !== null && !isWholeNumber(pagesPerStep, 2)) return "Invalid pages_per_step";
  const dimension = query.get("dimension");
  if (dimension !== null && !/^[a-z]{1,20}$/.test(dimension)) return "Invalid dimension";
  const grain = query.get("grain");
  if (grain !== null && grain !== "day" && grain !== "hour") return "Invalid grain";
  const minimum = query.get("min_measurements");
  return minimum !== null && !isWholeNumber(minimum, 4) ? "Invalid min_measurements" : undefined;
};

const pipeUrl = (host: string, name: string, qs: string): string =>
  [`${host}/v0/pipes/${name}.json`, qs].filter(Boolean).join("?");

const DAYS = ["date_from", "date_to"] as const;

const dayError = (query: URLSearchParams): string | undefined => {
  const malformed = DAYS.find((key) => query.has(key) && !isDay(optional(query, key)));
  return malformed === undefined ? undefined : `Invalid ${malformed}`;
};

const checkedFunnel = (name: string, query: URLSearchParams): Checked => {
  if (name !== "funnel") return { query: new URLSearchParams([...query].filter(([key]) => key !== "steps")) };
  const raw = query.get("steps");
  if (raw === null) return refused("Missing steps");
  const steps = parseFunnelSteps(raw);
  return typeof steps === "string" ? refused("Invalid steps") : { query: withParam(query, "steps", funnelStepsParam(steps)) };
};

const upstreamError: ProxyResult = {
  status: 502,
  body: { error: "Upstream error" },
};

const uncheckedFilters: ProxyResult = {
  status: 502,
  body: { error: "Could not check that this project’s workspace supports the filters chosen" },
};

const DAYS_ONLY = "A daily series is read in whole days: give date_from and date_to, not from_at or to_at";

const HOURLY_CAP = "An hourly series covers at most 744 buckets";

const BACKWARD_RANGE = "The range must end after it starts";

const CONVERSION_PATH_REFUSALS: readonly string[] = [
  "Conversion paths cover at most 366 days",
  `depth must be 1 to ${String(MAX_PATH_DEPTH)}`,
  "Give exactly one of goal_path, goal_event or goal_event_match",
];

const PIPE_REFUSALS: Readonly<Record<string, readonly string[]>> = {
  daily_series: [DAYS_ONLY],
  daily_engagement_series: [DAYS_ONLY],
  hourly_series: [HOURLY_CAP],
  hourly_engagement_series: [HOURLY_CAP],
  funnel: [
    "A funnel covers at most 366 days",
    "steps must be a list of 2 to 8 steps, each exactly one of a path, an event or a list of event conditions, with no step repeating the one before",
  ],
  web_vitals_score_breakdown: ["dimension must be one of route, page, device, browser, country"],
  conversion_paths: CONVERSION_PATH_REFUSALS,
  conversion_flows: [...CONVERSION_PATH_REFUSALS, `pages_per_step must be 1 to ${String(MAX_FLOW_PAGES_PER_STEP)}`],
};

const COMPARE_REFUSALS: readonly string[] = ["The compared period would start before 1970"];

const TO_AT_ALONE = "to_at ends an exact window, so it needs from_at";

const refusalsFor = (name: string, query: URLSearchParams): readonly string[] => [
  BACKWARD_RANGE,
  ...(PIPE_REFUSALS[name] ?? []),
  ...(query.has("compare") ? COMPARE_REFUSALS : []),
  ...(query.has("to_at") && !query.has("from_at") ? [TO_AT_ALONE] : []),
];

const HTTP_BAD_REQUEST = 400;

/** What Tinybird puts right after a thrown message: the error code, the thrown value, or the failing expression. */
const AFTER_THROWN_MESSAGE = ["(", ".", ":"];

const isThrown = (error: string, message: string): boolean => {
  const thrown = `[Error] ${message}`;
  return error === thrown || (error.startsWith(thrown) && AFTER_THROWN_MESSAGE.includes(error.charAt(thrown.length)));
};

const upstreamRefusal = async ({
  name,
  refusals,
  response,
}: {
  readonly name: string;
  readonly refusals: readonly string[];
  readonly response: Response;
}): Promise<ProxyResult> => {
  const { status } = response;
  const { error } = (await response.json().catch(() => ({}))) as { error?: unknown };
  if (isMissingReport({ name, status, error })) return MISSING_REPORT;
  if (status !== HTTP_BAD_REQUEST || typeof error !== "string") return upstreamError;
  const known = refusals.find((message) => error === message || isThrown(error, message));
  return known === undefined ? upstreamError : { status: HTTP_BAD_REQUEST, body: { error: known } };
};

export const proxyEndpoint = async (
  { name, query, authenticated }: ProxyRequest,
  { tinybird, tenantId, filtersOf, fetch }: ProxyDeps,
): Promise<ProxyResult> => {
  if (!authenticated) return { status: 401, body: { error: "Unauthorized" } };
  if (tenantId !== undefined && tenantId.trim() === "")
    return { status: 500, body: { error: "DASHBOARD_TENANT_ID is set but blank" } };
  if (!ALLOWED_ENDPOINTS.includes(name) || (tenantId && UNPINNED_ONLY.includes(name)))
    return { status: 404, body: { error: "Not found" } };
  if (!UNPINNED_ONLY.includes(name) && !tenantId && !query.get("tenant_id")?.trim())
    return { status: 400, body: { error: "tenant_id is required" } };

  const malformed = pagingError(query) ?? dayError(query);
  if (malformed !== undefined) return { status: 400, body: { error: malformed } };

  const goalPath = query.get("goal_path");
  if (goalPath !== null && !isValidGoalPath(goalPath))
    return { status: 400, body: { error: "Invalid goal_path" } };
  const goalEvent = query.get("goal_event");
  if (goalEvent !== null && !isValidGoalEvent(goalEvent))
    return { status: 400, body: { error: "Invalid goal_event" } };
  const goalEventMatch = query.get("goal_event_match");
  const conditions = goalEventMatch === null ? undefined : parseEventMatchParam(goalEventMatch);
  if (typeof conditions === "string")
    return { status: 400, body: { error: "Invalid goal_event_match" } };
  const funnel = checkedFunnel(name, query);
  if ("error" in funnel) return { status: 400, body: { error: funnel.error } };
  const goalDenominator = query.get("goal_denominator");
  if (goalDenominator !== null && !isDenominator(goalDenominator))
    return { status: 400, body: { error: "Invalid goal_denominator" } };

  for (const key of ["from_at", "to_at", "as_of"]) {
    const instant = query.get(key);
    if (instant !== null && !isValidInstant(instant))
      return { status: 400, body: { error: `Invalid ${key}` } };
  }

  const bucket = query.get("bucket_hours");
  if (bucket !== null && !(/^\d{1,2}$/.test(bucket) && Number(bucket) >= 1 && Number(bucket) <= 24))
    return { status: 400, body: { error: "Invalid bucket_hours" } };

  const tz = query.get("tz");
  if (tz !== null && !isValidTimeZone(tz))
    return { status: 400, body: { error: "Invalid tz" } };

  const validated = conditions === undefined ? funnel.query : withParam(funnel.query, "goal_event_match", eventMatchParam(conditions));
  const compared = comparedQuery(validated);
  if ("error" in compared) return { status: 400, body: { error: compared.error } };

  const qs = forwardedQuery(compared.query, tenantId);
  const url = pipeUrl(tinybird.host, name, qs);

  const ask = async (): Promise<ProxyResult> => {
    try {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${tinybird.token}` },
        redirect: "manual",
      });
      return response.ok
        ? { status: 200, body: await response.json() }
        : await upstreamRefusal({ name, refusals: refusalsFor(name, compared.query), response });
    } catch {
      return upstreamError;
    }
  };
  if (!hasChosenFilters(compared.query)) return ask();

  const [answer, accepted] = await Promise.all([ask(), filtersOf(tinybird)]);
  const taken = accepted?.get(name);
  if (taken === undefined) return answer.status === 200 ? uncheckedFilters : answer;
  const unsupported = unsupportedFilters(compared.query, taken);
  return unsupported.length === 0 ? answer : unsupportedFilterAnswer(unsupported);
};
