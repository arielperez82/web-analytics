import { describe, expect, it } from "vitest";

import { type AcceptedFilters, createFilterLookup, type FilterStore, unsupportedFilters } from "./report-filters";

const TINYBIRD = { host: "http://tb.test", token: "read-token" };

const listing = (pipes: unknown) => ({ pipes });

const pipe = (name: string, ...nodes: readonly (readonly string[])[]) => ({
  name,
  nodes: nodes.map((params) => ({ name: "n", params: params.map((param) => ({ name: param, type: "String" })) })),
});

const createServer = (answers: readonly (() => Promise<Response>)[]) => {
  const asked: { readonly url: string; readonly authorization: string | null; readonly redirect?: string }[] = [];
  return {
    asked,
    fetch: async (url: string, init?: RequestInit) => {
      asked.push({ url, authorization: new Headers(init?.headers).get("authorization"), redirect: init?.redirect });
      const answer = answers[Math.min(asked.length, answers.length) - 1];
      if (answer === undefined) throw new Error("the server was given no answers");
      return answer();
    },
  };
};

const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

const plain = (accepted: AcceptedFilters | undefined) =>
  accepted && Object.fromEntries([...accepted].map(([name, params]) => [name, [...params].sort()]));

describe("the filters each report accepts", () => {
  it("are read from the workspace, every step of a report counted", async () => {
    const server = createServer([answer(listing([pipe("funnel", ["source"], [], ["page", "source"]), pipe("domains", [])]))]);
    const lookup = createFilterLookup({ fetch: server.fetch, now: () => 0 });

    expect(plain(await lookup(TINYBIRD))).toEqual({ funnel: ["page", "source"], domains: [] });
    expect(server.asked).toEqual([
      { url: "http://tb.test/v0/pipes?attrs=name&node_attrs=name,params", authorization: "Bearer read-token", redirect: "manual" },
    ]);
  });

  it("are asked for once by requests that arrive together, and again after five minutes", async () => {
    const clock = { now: 0 };
    const server = createServer([answer(listing([pipe("funnel", ["source"])]))]);
    const lookup = createFilterLookup({ fetch: server.fetch, now: () => clock.now });

    await Promise.all([lookup(TINYBIRD), lookup(TINYBIRD)]);
    clock.now = 299_999;
    await lookup(TINYBIRD);
    expect(server.asked).toHaveLength(1);

    clock.now = 300_000;
    await lookup(TINYBIRD);
    expect(server.asked).toHaveLength(2);
  });

  it.each([
    ["host", { ...TINYBIRD, host: "http://other.test" }],
    ["token", { ...TINYBIRD, token: "other-token" }],
  ])("are kept apart for another %s", async (_part, other) => {
    const server = createServer([answer(listing([pipe("funnel", ["source"])])), answer(listing([pipe("funnel", [])]))]);
    const lookup = createFilterLookup({ fetch: server.fetch, now: () => 0 });

    expect(plain(await lookup(TINYBIRD))).toEqual({ funnel: ["source"] });
    expect(plain(await lookup(other))).toEqual({ funnel: [] });
  });

  it.each([
    ["the workspace refuses", answer({ error: "no" }, 403)],
    ["the network fails", () => Promise.reject(new Error("boom"))],
    ["the answer is not JSON", async () => new Response("<html>")],
    ["there is no list", answer({})],
    ["a report has no name", answer(listing([{ nodes: [] }]))],
    ["a report lists no steps", answer(listing([{ name: "funnel" }]))],
    ["a step's filters are malformed", answer(listing([{ name: "funnel", nodes: [{ params: [{ type: "String" }] }] }]))],
  ])("are unknown when %s, and the next request asks again", async (_why, broken) => {
    const server = createServer([broken, answer(listing([pipe("funnel", ["source"])]))]);
    const lookup = createFilterLookup({ fetch: server.fetch, now: () => 0 });

    expect(await lookup(TINYBIRD)).toBeUndefined();
    expect(plain(await lookup(TINYBIRD))).toEqual({ funnel: ["source"] });
  });

  it("count a step that takes none as taking none", async () => {
    const server = createServer([answer(listing([{ name: "funnel", nodes: [{ name: "n" }] }]))]);

    expect(plain(await createFilterLookup({ fetch: server.fetch, now: () => 0 })(TINYBIRD))).toEqual({ funnel: [] });
  });
});

describe("what the lookup holds between requests", () => {
  const lookupWith = (clock: { readonly now: number }) => {
    const held: FilterStore = new Map();
    const { fetch } = createServer([answer(listing([pipe("funnel", ["source"])]))]);
    return { held, lookup: createFilterLookup({ fetch, now: () => clock.now, held }) };
  };

  it("never includes the token", async () => {
    const { held, lookup } = lookupWith({ now: 0 });

    await lookup(TINYBIRD);

    expect([...held.keys()]).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)]);
  });

  it("drops what has run out as soon as another workspace is asked about", async () => {
    const clock = { now: 0 };
    const { held, lookup } = lookupWith(clock);
    await lookup(TINYBIRD);
    clock.now = 300_000;

    await lookup({ ...TINYBIRD, token: "other-token" });

    expect(held.size).toBe(1);
  });
});

describe("unsupportedFilters", () => {
  const asked = new URLSearchParams("tenant_id=acme&tz=Asia/Tokyo&date_from=2026-11-10&limit=5&compare=previous_period&source=google&page=/pricing");

  it("names the chosen filters a report does not accept", () => {
    expect(unsupportedFilters(asked, new Set(["page"]))).toEqual(["the source filter"]);
  });

  it("names none when the report accepts them all", () => {
    expect(unsupportedFilters(asked, new Set(["page", "source"]))).toEqual([]);
  });
});
