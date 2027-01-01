import { METRICS } from "@/lib/metrics";
import { vi } from "vitest";

export type ApiRow = Readonly<Record<string, string | number | null | readonly string[]>>;
export type MetricRows = Readonly<Record<string, readonly ApiRow[]>>;
type Route = readonly ApiRow[] | MetricRows | ((query: URLSearchParams) => readonly ApiRow[] | MetricRows);


export type FakeApi = {
  readonly requestsTo: (endpoint: string) => readonly URLSearchParams[];
};

const ENDPOINT_PATH = /^\/api\/(?:endpoints\/([^?]+)|(series))\?(.*)$/;

const seriesOf = (rows: readonly ApiRow[] | MetricRows): MetricRows =>
  Array.isArray(rows)
    ? Object.fromEntries(METRICS.map((metric) => [metric, rows]))
    : (rows as MetricRows);

const bodyOf = (endpoint: string, query: URLSearchParams, rows: readonly ApiRow[] | MetricRows) =>
  endpoint === "series" ? { grain: query.get("grain") ?? "day", series: seriesOf(rows) } : { data: rows };

export const installFakeApi = (routes: Readonly<Record<string, Route>>): FakeApi => {
  const requests: { readonly endpoint: string; readonly query: URLSearchParams }[] = [];
  vi.stubGlobal("fetch", (input: string) => {
    const match = ENDPOINT_PATH.exec(input);
    const endpoint = match?.[1] ?? match?.[2] ?? "";
    const query = new URLSearchParams(match?.[3] ?? "");
    requests.push({ endpoint, query });
    const route = routes[endpoint];
    if (route === undefined)
      return Promise.resolve(new Response(JSON.stringify({ error: `no fake for ${endpoint}` }), { status: 404 }));
    const rows = typeof route === "function" ? route(query) : route;
    return Promise.resolve(new Response(JSON.stringify(bodyOf(endpoint, query, rows))));
  });
  return {
    requestsTo: (endpoint) =>
      requests.filter((request) => request.endpoint === endpoint).map((request) => request.query),
  };
};

export const removeFakeApi = (): void => {
  vi.unstubAllGlobals();
};

type Failure = { readonly status: number; readonly error: string };

export const failOnce = (
  endpoint: string,
  only: (query: URLSearchParams) => boolean = () => true,
  failure: Failure = { status: 500, error: "warehouse down" },
) => {
  const real = globalThis.fetch;
  const seen: boolean[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const name = /\/api\/(?:endpoints\/)?([^?]+)/.exec(input)?.[1] ?? "";
    const target = name === endpoint && only(new URLSearchParams(input.split("?")[1] ?? ""));
    const first = target && seen.length === 0;
    if (target) seen.push(true);
    return first
      ? Promise.resolve(new Response(JSON.stringify({ error: failure.error }), { status: failure.status }))
      : real(input, init);
  });
};

/** A workspace older than the dashboard: these endpoints answer that it cannot, the rest answer as before. */
export const lackReports = (endpoints: readonly string[], message: string) => {
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const name = /\/api\/(?:endpoints\/)?([^?]+)/.exec(input)?.[1] ?? "";
    return endpoints.includes(name)
      ? Promise.resolve(new Response(JSON.stringify({ error: message }), { status: 501 }))
      : real(input, init);
  });
};
