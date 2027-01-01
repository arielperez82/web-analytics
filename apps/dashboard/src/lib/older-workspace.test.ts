import { describe, expect, it } from "vitest";

import { type ProxyDeps, proxyEndpoint } from "./endpoint-proxy";
import type { AcceptedFilters } from "./report-filters";

const answering = (status: number, body: unknown, accepted?: AcceptedFilters): ProxyDeps => ({
  tinybird: { host: "http://tb.test", token: "secret-token" },
  tenantId: "acme",
  filtersOf: async () => accepted,
  fetch: async () => new Response(JSON.stringify(body), { status }),
});

const ask = (name: string, deps: ProxyDeps, query = "") =>
  proxyEndpoint({ name, query: new URLSearchParams(query), authenticated: true }, deps);

const MISSING = {
  status: 501,
  body: { error: "This project’s workspace does not have this report yet. Updating the workspace adds it." },
};

const UPSTREAM = { status: 502, body: { error: "Upstream error" } };

describe("a workspace older than the dashboard", () => {
  it("is said to lack a report when Tinybird has no pipe of that name", async () => {
    expect(await ask("conversion_flows", answering(404, { error: "The pipe 'conversion_flows' does not exist" }))).toEqual(MISSING);
  });

  it.each([
    ["another pipe is the missing one", 404, { error: "The pipe 'helper' does not exist" }],
    ["a 404 says something else", 404, { error: "Not found" }],
    ["a 404 has no message", 404, {}],
    ["a 404 message is not text", 404, { error: ["The pipe 'conversion_flows' does not exist"] }],
    ["a 404 is not a record", 404, null],
    ["the token may not read the report", 403, { error: "The token you have provided doesn't have access to this resource" }],
    ["the words come with another failure", 500, { error: "The pipe 'conversion_flows' does not exist" }],
  ])("is not blamed when %s", async (_label, status, body) => {
    expect(await ask("conversion_flows", answering(status, body))).toEqual(UPSTREAM);
  });
});

describe("a filter the workspace's report is too old to take", () => {
  const UNFILTERED = { data: [{ sessions: 900 }] };
  const taking = (...params: readonly string[]) => answering(200, UNFILTERED, new Map([["top_pages", new Set(params)]]));

  it("is refused by name, so unfiltered figures are never read as filtered", async () => {
    expect(await ask("top_pages", taking("page"), "source=google&page=/pricing")).toEqual({
      status: 501,
      body: { error: "On this project’s workspace, this report does not support the source filter yet. Updating the workspace adds it." },
    });
  });

  it("is listed with the others the report does not take", async () => {
    expect(await ask("top_pages", taking(), "source=google&device=desktop&from_at=2026-11-10T00:00:00Z&to_at=2026-11-11T00:00:00Z")).toMatchObject({
      status: 501,
      body: { error: expect.stringContaining("the device filter, the source filter and an exact time range") },
    });
  });

  it("is passed on when the report takes it", async () => {
    expect(await ask("top_pages", taking("source"), "source=google")).toEqual({ status: 200, body: UNFILTERED });
  });

  it.each([
    ["the workspace could not say what it takes", answering(200, UNFILTERED)],
    ["the workspace's list leaves the report out", answering(200, UNFILTERED, new Map())],
  ])("is an error worth retrying, not figures, when %s", async (_why, deps) => {
    expect(await ask("top_pages", deps, "source=google")).toEqual({
      status: 502,
      body: { error: "Could not check that this project’s workspace supports the filters chosen" },
    });
  });

  it("does not hide that the whole report is missing", async () => {
    const deps = answering(404, { error: "The pipe 'top_pages' does not exist" }, new Map());
    expect(await ask("top_pages", deps, "source=google")).toEqual(MISSING);
  });

  it("is not looked up when none is chosen", async () => {
    const deps: ProxyDeps = {
      ...answering(200, UNFILTERED),
      filtersOf: async () => {
        throw new Error("looked up");
      },
    };
    expect(await ask("top_pages", deps, "tz=Asia/Tokyo&date_from=2026-11-10&limit=5&source=")).toMatchObject({ status: 400 });
    expect(await ask("top_pages", deps, "tz=Asia/Tokyo&date_from=2026-11-10&limit=5")).toEqual({ status: 200, body: UNFILTERED });
  });
});
