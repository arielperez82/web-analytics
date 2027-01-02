import { createHash } from "node:crypto";

import { isRecord } from "./json";

type Tinybird = { readonly host: string; readonly token: string };

/** The parameters each report takes, by report name. */
export type AcceptedFilters = ReadonlyMap<string, ReadonlySet<string>>;

/** Undefined when the workspace could not say, which is not the same as taking none. */
export type FilterLookup = (tinybird: Tinybird) => Promise<AcceptedFilters | undefined>;

type Held = { readonly until: number; readonly answer: ReturnType<FilterLookup> };

/** By a digest of the workspace and its token, so no token stays here after the person who pasted it has signed out. */
export type FilterStore = Map<string, Held>;

type LookupDeps = {
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
  readonly now: () => number;
  readonly held?: FilterStore;
};

const LISTED_FOR_MS = 5 * 60 * 1000;

/**
 * What a viewer can choose that changes what a figure means. Tinybird ignores a parameter a report does not take and
 * answers as if it had not been sent, so a report older than one of these would show figures it did not narrow.
 */
const CHOSEN_FILTERS: Readonly<Record<string, string>> = {
  domain: "the domain filter",
  location: "the country filter",
  device: "the device filter",
  browser: "the browser filter",
  source: "the source filter",
  channel: "the channel filter",
  campaign: "the campaign filter",
  page: "the page filter",
  include_bots: "including bots",
  from_at: "an exact time range",
  to_at: "an exact time range",
  goal_event: "event goals",
  goal_event_match: "goals with event conditions",
  goal_denominator: "this goal’s rate",
};

const paramsOf = (node: unknown): readonly string[] | undefined => {
  if (!isRecord(node)) return undefined;
  const { params = [] } = node;
  if (!Array.isArray(params)) return undefined;
  const names = params.map((param: unknown) => (isRecord(param) ? param.name : undefined));
  return names.every((name): name is string => typeof name === "string") ? names : undefined;
};

const reportOf = (pipe: unknown): readonly [string, ReadonlySet<string>] | undefined => {
  if (!isRecord(pipe) || typeof pipe.name !== "string" || !Array.isArray(pipe.nodes)) return undefined;
  const steps = pipe.nodes.map(paramsOf);
  return steps.every((step) => step !== undefined) ? [pipe.name, new Set(steps.flat())] : undefined;
};

const readListing = (body: unknown): AcceptedFilters | undefined => {
  if (!isRecord(body) || !Array.isArray(body.pipes)) return undefined;
  const reports = body.pipes.map(reportOf);
  return reports.every((report) => report !== undefined) ? new Map(reports) : undefined;
};

/** Reads every report's filters at once and shares the answer for a few minutes. An answer it could not read is not kept. */
export const createFilterLookup = ({ fetch, now, held = new Map() }: LookupDeps): FilterLookup => {
  const dropRunOut = () => {
    for (const [key, { until }] of held) if (now() >= until) held.delete(key);
  };
  const ask: FilterLookup = async ({ host, token }) => {
    try {
      const response = await fetch(`${host}/v0/pipes?attrs=name&node_attrs=name,params`, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: "manual",
      });
      return response.ok ? readListing(await response.json()) : undefined;
    } catch {
      return undefined;
    }
  };
  return async (tinybird) => {
    const key = createHash("sha256").update(JSON.stringify([tinybird.host, tinybird.token])).digest("hex");
    const kept = held.get(key);
    if (kept !== undefined && now() < kept.until) return kept.answer;
    dropRunOut();
    const entry = { until: now() + LISTED_FOR_MS, answer: ask(tinybird) };
    held.set(key, entry);
    const accepted = await entry.answer;
    if (accepted === undefined && held.get(key) === entry) held.delete(key);
    return accepted;
  };
};

const chosenIn = (query: URLSearchParams): readonly (readonly [string, string])[] =>
  Object.entries(CHOSEN_FILTERS).filter(([key]) => query.get(key)?.trim());

export const hasChosenFilters = (query: URLSearchParams): boolean => chosenIn(query).length > 0;

export const unsupportedFilters = (query: URLSearchParams, accepted: ReadonlySet<string>): readonly string[] => [
  ...new Set(chosenIn(query).filter(([key]) => !accepted.has(key)).map(([, label]) => label)),
];
