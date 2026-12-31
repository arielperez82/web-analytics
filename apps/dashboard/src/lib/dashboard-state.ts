import { type CampaignDimension, DEFAULT_CAMPAIGN_DIMENSIONS, parseCampaignDimensions, sameDimensions } from "./campaign-dimensions";
import { type CompareChoice, isCompareChoice } from "./compare-window";
import { isPathDepth } from "./conversion-paths";
import { FILTER_KEYS, type Filters } from "./filters";
import { MAX_GOAL_NAME_LENGTH } from "./goals";
import { isValidTimeZone } from "./time-zone";

export const DEFAULT_DAYS = 7;

export const PRESETS = ["last_24_hours", "yesterday", "this_week", "this_month", "this_year", "last_12_months", "all_time"] as const;
export type Preset = (typeof PRESETS)[number];

type Shortcut = { readonly label: string; readonly range: Range };

export type Range =
  | { readonly days: number }
  | { readonly preset: Preset }
  | { readonly from: string; readonly to: string };

export const SHORTCUTS: readonly Shortcut[] = [
  { label: "Yesterday", range: { preset: "yesterday" } },
  { label: "Today", range: { days: 1 } },
  { label: "Last 24 Hours", range: { preset: "last_24_hours" } },
  { label: "Last 7 Days", range: { days: 7 } },
  { label: "This Week", range: { preset: "this_week" } },
  { label: "Last 30 Days", range: { days: 30 } },
  { label: "This Month", range: { preset: "this_month" } },
  { label: "Last 90 Days", range: { days: 90 } },
  { label: "This Year", range: { preset: "this_year" } },
  { label: "Last 12 Months", range: { preset: "last_12_months" } },
  { label: "All Time", range: { preset: "all_time" } },
];

export type Grain = "day" | "hour";

export type Compare = Exclude<CompareChoice, "previous_period"> | "off";

export type DashboardState = {
  readonly range: Range;
  readonly grain?: Grain;
  readonly compare?: Compare;
  readonly project?: string;
  readonly tenant?: string;
  readonly domain?: string;
  readonly filters: Filters;
  readonly includeBots?: boolean;
  readonly tz?: string;
  readonly campaignBy?: readonly CampaignDimension[];
  readonly page?: string;
  readonly steps?: string;
  readonly goal?: string;
  readonly depth?: number;
};

export const isRealDay = (value: string | null): value is string =>
  value !== null &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

const isCompare = (value: string | null): value is Compare =>
  value === "off" || (value !== null && value !== "previous_period" && isCompareChoice(value));

const isGrain = (value: string | null): boolean => value === "day" || value === "hour";

const parseRange = (search: URLSearchParams): Range => {
  const from = search.get("from");
  const to = search.get("to");
  if (isRealDay(from) && isRealDay(to) && from <= to) return { from, to };
  const preset = PRESETS.find((name) => name === search.get("range"));
  if (preset !== undefined) return { preset };
  const days = Number(search.get("days"));
  const known = SHORTCUTS.find((shortcut) => "days" in shortcut.range && shortcut.range.days === days);
  return known !== undefined && "days" in known.range ? { days: known.range.days } : { days: DEFAULT_DAYS };
};

const MAX_PAGE_LENGTH = 1000;

const parsePage = (value: string | null): string | undefined =>
  value !== null && value.startsWith("/") && value.length <= MAX_PAGE_LENGTH ? value : undefined;

const parseGoal = (value: string | null): string | undefined =>
  value !== null && value !== "" && value.length <= MAX_GOAL_NAME_LENGTH ? value : undefined;

const parseDepth = (value: string | null): number | undefined =>
  value !== null && isPathDepth(value) ? Number(value) : undefined;

export const parseState = (search: URLSearchParams): DashboardState => {
  const project = search.get("project");
  const domain = search.get("domain");
  const tenant = search.get("tenant");
  const tz = search.get("tz");
  const campaignBy = parseCampaignDimensions(search.get("utm"));
  const page = parsePage(search.get("page"));
  const steps = search.get("steps");
  const goal = parseGoal(search.get("goal"));
  const depth = parseDepth(search.get("depth"));
  return {
    range: parseRange(search),
    ...(project ? { project } : {}),
    ...(tenant !== null ? { tenant } : {}),
    ...(domain ? { domain } : {}),
    ...(tz !== null && isValidTimeZone(tz) ? { tz } : {}),
    ...(search.get("bots") === "1" ? { includeBots: true } : {}),
    ...(campaignBy !== undefined ? { campaignBy } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(steps ? { steps } : {}),
    ...(goal !== undefined ? { goal } : {}),
    ...(depth !== undefined ? { depth } : {}),
    ...(isCompare(search.get("compare")) ? { compare: search.get("compare") as Compare } : {}),
    ...(isGrain(search.get("grain")) ? { grain: search.get("grain") as Grain } : {}),
    filters: Object.fromEntries(
      FILTER_KEYS.flatMap((key) => {
        const value = search.get(key);
        return value ? [[key, value]] : [];
      }),
    ),
  };
};

export const toSearch = ({ range, grain, compare, project, tenant, domain, filters, includeBots, tz, campaignBy, page, steps, goal, depth }: DashboardState): string =>
  new URLSearchParams([
    ...("from" in range
      ? [["from", range.from], ["to", range.to]]
      : "preset" in range
        ? [["range", range.preset]]
        : range.days === DEFAULT_DAYS
          ? []
          : [["days", String(range.days)]]),
    ...(project ? [["project", project]] : []),
    ...(tenant !== undefined ? [["tenant", tenant]] : []),
    ...(domain ? [["domain", domain]] : []),
    ...(includeBots ? [["bots", "1"]] : []),
    ...(tz ? [["tz", tz]] : []),
    ...(grain ? [["grain", grain]] : []),
    ...(compare ? [["compare", compare]] : []),
    ...(campaignBy !== undefined && !sameDimensions(campaignBy, DEFAULT_CAMPAIGN_DIMENSIONS) ? [["utm", campaignBy.join(",")]] : []),
    ...(page !== undefined ? [["page", page]] : []),
    ...(steps ? [["steps", steps]] : []),
    ...(goal !== undefined ? [["goal", goal]] : []),
    ...(depth !== undefined ? [["depth", String(depth)]] : []),
    ...FILTER_KEYS.flatMap((key) => {
      const value = filters[key];
      return value ? [[key, value]] : [];
    }),
  ]).toString();

export const drillDay = (state: DashboardState, day: string): DashboardState => {
  const { grain: _grain, ...rest } = state;
  return "from" in state.range && state.range.from === day && state.range.to === day
    ? { ...rest, range: { days: DEFAULT_DAYS } }
    : { ...rest, range: { from: day, to: day }, grain: "hour" };
};

const NOTHING_OF_THE_LAST_PROJECT = {
  tenant: undefined,
  domain: undefined,
  page: undefined,
  steps: undefined,
  goal: undefined,
  depth: undefined,
  filters: {},
} as const;

export const inProject = (state: DashboardState, project: string): DashboardState => ({ ...state, ...NOTHING_OF_THE_LAST_PROJECT, project });

export const withoutPage = ({ page: _page, ...rest }: DashboardState): DashboardState => rest;

export const hrefWithSearch = (pathname: string, search: string): string => {
  const bare = search.startsWith("?") ? search.slice(1) : search;
  return bare === "" ? pathname : `${pathname}?${bare}`;
};

export const hrefFor = (pathname: string, state: DashboardState): string => hrefWithSearch(pathname, toSearch(state));

export type RouteQuery = Readonly<Record<string, string | readonly string[] | undefined>>;

const searchOf = (query: RouteQuery): URLSearchParams =>
  new URLSearchParams(
    Object.entries(query).flatMap(([key, value]) =>
      value === undefined ? [] : (typeof value === "string" ? [value] : value).map((item): [string, string] => [key, item]),
    ),
  );

export const pageScreenFor = (query: RouteQuery): string | undefined => {
  const search = searchOf(query);
  return parseState(search).page === undefined ? undefined : hrefWithSearch("/reports/paths", search.toString());
};

export const tenantLabel = (tenant: string): string => (tenant === "" ? "No Tenant" : tenant);
