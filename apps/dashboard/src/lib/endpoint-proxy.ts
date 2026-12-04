import { closedWindow, COMPARE_PARAMS, type CompareChoice, comparedWindow, isCompareChoice, isDay, isValidInstant } from "./compare-window";
import { eventMatchParam, parseEventMatchParam } from "./event-match";
import { funnelStepsParam, parseFunnelSteps } from "./funnel-steps";
import { isDenominator, isValidGoalEvent, isValidGoalPath } from "./goals";
import { isValidTimeZone, localDay } from "./time-zone";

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
  "funnel",
  "conversions",
  "conversion_summary",
  "top_locations",
  "top_devices",
  "top_browsers",
  "web_vitals_current",
  "web_vitals_distribution",
  "web_vitals_routes",
  "web_vitals_timeseries",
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
  "include_bots",
  "goal_path",
  "goal_event",
  "goal_event_match",
  "goal_denominator",
  "tz",
  "from_at",
  "bucket_hours",
  "to_at",
  "compare_from",
  "compare_to",
  "compare_from_at",
  "compare_to_at",
  "pathname",
  "steps",
];

export type ProxyDeps = {
  readonly tinybird: { readonly host: string; readonly token: string };
  readonly tenantId?: string;
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
  readonly now?: () => Date;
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

const windowOf = (query: URLSearchParams) => ({
  date_from: optional(query, "date_from"),
  date_to: optional(query, "date_to"),
  from_at: optional(query, "from_at"),
  to_at: optional(query, "to_at"),
});

const legacyCompareGuard = (query: URLSearchParams): Checked | undefined =>
  COMPARE_PARAMS.some((key) => query.has(key)) ? refused("Comparison dates are worked out by the server; send compare") : undefined;

const missingChoiceGuard = (query: URLSearchParams): Checked | undefined =>
  query.get("include_previous_period") === "true" ? refused("include_previous_period needs compare") : undefined;

const resolved = (query: URLSearchParams, choice: CompareChoice, now: Date): Checked => {
  const window = windowOf(query);
  const closed = closedWindow({ window, now });
  const compared = comparedWindow({ compare: choice, window: closed, zone: query.get("tz") ?? "UTC" });
  if (compared === undefined) return refused("compare needs a complete, ordered window");
  const filled = closed.to_at === window.to_at ? {} : { to_at: closed.to_at ?? "" };
  return {
    query: new URLSearchParams([
      ...[...query.entries()].filter(([key]) => key !== "compare" && !(key in filled)),
      ...Object.entries({ ...filled, ...compared }),
    ]),
  };
};

const comparedQuery = (query: URLSearchParams, now: Date): Checked => {
  const legacy = legacyCompareGuard(query);
  if (legacy !== undefined) return legacy;
  const choice = query.get("compare");
  if (choice === null) return missingChoiceGuard(query) ?? { query };
  return isCompareChoice(choice) ? resolved(query, choice, now) : refused("Invalid compare");
};

export const MAX_LIMIT = 1000;
export const MAX_SEARCH_LENGTH = 200;
export const MAX_PATHNAME_LENGTH = 1000;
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
  return pathname !== null && pathname.length > MAX_PATHNAME_LENGTH ? "Invalid pathname" : undefined;
};

const BEFORE_ANY_DATA = "2010-01-01";

const STARTS_AT_FIRST_DATA: readonly string[] = ["daily_series", "daily_engagement_series", "funnel"];

const pipeUrl = (host: string, name: string, qs: string): string =>
  [`${host}/v0/pipes/${name}.json`, qs].filter(Boolean).join("?");

const earliestDay = async (
  query: URLSearchParams,
  { tinybird, tenantId, fetch }: ProxyDeps,
): Promise<string | undefined> => {
  const tenant = tenantId || query.get("tenant_id");
  const qs = new URLSearchParams(tenant ? [["tenant_id", tenant]] : []).toString();
  try {
    const response = await fetch(pipeUrl(tinybird.host, "domains", qs), {
      headers: { Authorization: `Bearer ${tinybird.token}` },
    });
    if (!response.ok) return undefined;
    const { data } = (await response.json()) as { data?: readonly { domain?: string; first_seen?: string }[] };
    const domain = query.get("domain");
    const first = (data ?? [])
      .filter((row) => domain === null || row.domain === domain)
      .map((row) => row.first_seen ?? "")
      .filter(Boolean)
      .toSorted()[0];
    return first ? localDay(new Date(`${first.replace(" ", "T")}Z`), query.get("tz") ?? "UTC") : undefined;
  } catch {
    return undefined;
  }
};

const startingAtFirstData = async (
  name: string,
  query: URLSearchParams,
  deps: ProxyDeps,
): Promise<URLSearchParams> => {
  const from = optional(query, "date_from");
  if (!STARTS_AT_FIRST_DATA.includes(name) || !isDay(from) || from >= BEFORE_ANY_DATA) return query;
  const first = await earliestDay(query, deps);
  return first && first > from ? new URLSearchParams([...query.entries()].map(([k, v]) => [k, k === "date_from" ? first : v])) : query;
};

const FUNNEL_DAYS = ["date_from", "date_to"] as const;

const checkedFunnel = (name: string, query: URLSearchParams): Checked => {
  if (name !== "funnel") return { query: new URLSearchParams([...query].filter(([key]) => key !== "steps")) };
  const malformedDay = FUNNEL_DAYS.find((key) => query.has(key) && !isDay(optional(query, key)));
  if (malformedDay !== undefined) return refused(`Invalid ${malformedDay}`);
  const raw = query.get("steps");
  if (raw === null) return refused("Missing steps");
  const steps = parseFunnelSteps(raw);
  return typeof steps === "string" ? refused("Invalid steps") : { query: withParam(query, "steps", funnelStepsParam(steps)) };
};

const upstreamError: ProxyResult = {
  status: 502,
  body: { error: "Upstream error" },
};

const PIPE_REFUSALS: Readonly<Record<string, readonly string[]>> = {
  funnel: [
    "A funnel covers at most 366 days",
    "steps must be a list of 2 to 8 steps, each exactly one of a path, an event or a list of event conditions, with no step repeating the one before",
  ],
};

const HTTP_BAD_REQUEST = 400;

const pipeRefusal = async (name: string, response: Response): Promise<ProxyResult> => {
  if (response.status !== HTTP_BAD_REQUEST) return upstreamError;
  const { error } = (await response.json().catch(() => ({}))) as { error?: unknown };
  const known = typeof error === "string" ? (PIPE_REFUSALS[name] ?? []).find((message) => error.includes(message)) : undefined;
  return known === undefined ? upstreamError : { status: HTTP_BAD_REQUEST, body: { error: known } };
};

export const proxyEndpoint = async (
  { name, query, authenticated }: ProxyRequest,
  { tinybird, tenantId, fetch, now }: ProxyDeps,
): Promise<ProxyResult> => {
  if (!authenticated) return { status: 401, body: { error: "Unauthorized" } };
  if (tenantId !== undefined && tenantId.trim() === "")
    return { status: 500, body: { error: "DASHBOARD_TENANT_ID is set but blank" } };
  if (!ALLOWED_ENDPOINTS.includes(name) || (tenantId && UNPINNED_ONLY.includes(name)))
    return { status: 404, body: { error: "Not found" } };
  if (!UNPINNED_ONLY.includes(name) && !tenantId && !query.get("tenant_id")?.trim())
    return { status: 400, body: { error: "tenant_id is required" } };

  const paging = pagingError(query);
  if (paging !== undefined) return { status: 400, body: { error: paging } };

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

  for (const key of ["from_at", "to_at"]) {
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
  const at = (now ?? (() => new Date()))();
  const started = await startingAtFirstData(name, validated, { tinybird, tenantId, fetch });
  const compared = comparedQuery(started, at);
  if ("error" in compared) return { status: 400, body: { error: compared.error } };

  const qs = forwardedQuery(compared.query, tenantId);
  const url = pipeUrl(tinybird.host, name, qs);

  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${tinybird.token}` },
    });
    return response.ok
      ? { status: 200, body: await response.json() }
      : await pipeRefusal(name, response);
  } catch {
    return upstreamError;
  }
};
