import { describe, expect, it } from "vitest";

import { ALLOWED_ENDPOINTS, type ProxyDeps, proxyEndpoint } from "./endpoint-proxy";

type Call = { readonly url: string; readonly authorization: string | null };

const createFakeDeps = (
  overrides: Partial<ProxyDeps> = {},
): { readonly deps: ProxyDeps; readonly calls: Call[] } => {
  const calls: Call[] = [];
  const deps: ProxyDeps = {
    tinybird: { host: "http://tb.test", token: "secret-token" },
    fetch: async (url, init) => {
      calls.push({
        url: String(url),
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return new Response(JSON.stringify({ data: [{ ok: 1 }] }), { status: 200 });
    },
    ...overrides,
  };
  return { deps, calls };
};

const TENANT = "acme";

const untenantedRequest = (name: string, query = "", authenticated = true) => ({
  name,
  query: new URLSearchParams(query),
  authenticated,
});

const request = (name: string, query = "", authenticated = true) =>
  untenantedRequest(
    name,
    new URLSearchParams(query).has("tenant_id") ? query : [query, `tenant_id=${TENANT}`].filter(Boolean).join("&"),
    authenticated,
  );

describe("proxyEndpoint", () => {
  it("returns 401 and never calls Tinybird when unauthenticated", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("top_pages", "", false), deps);
    expect(result.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("returns 404 for endpoints outside the allowlist", async () => {
    const { deps, calls } = createFakeDeps();
    for (const name of ["analytics_hits", "../tokens", "top_pages.csv", "nope"]) {
      expect((await proxyEndpoint(request(name), deps)).status).toBe(404);
    }
    expect(calls).toHaveLength(0);
  });

  it("calls the pipe with the server-side token and returns the body", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("top_pages", "domain=a.com"), deps);
    expect(result).toEqual({ status: 200, body: { data: [{ ok: 1 }] } });
    expect(calls[0]).toEqual({
      url: "http://tb.test/v0/pipes/top_pages.json?tenant_id=acme&domain=a.com",
      authorization: "Bearer secret-token",
    });
  });

  it("forwards only known params", async () => {
    const { deps, calls } = createFakeDeps();
    await proxyEndpoint(
      request("visitor_counts", "date_from=2026-01-01&date_to=2026-01-31&token=evil&like_filter=%25x"),
      deps,
    );
    expect(calls[0].url).toBe(
      "http://tb.test/v0/pipes/visitor_counts.json?date_from=2026-01-01&date_to=2026-01-31&tenant_id=acme",
    );
  });

  it("does not forward a single-metric choice to the series pipes", async () => {
    const { deps, calls } = createFakeDeps();
    await proxyEndpoint(request("daily_series", "metric=known&include_bots=1"), deps);
    expect(calls[0].url).toBe("http://tb.test/v0/pipes/daily_series.json?tenant_id=acme&include_bots=1");
  });

  it("forwards the include-bots switch", async () => {
    const { deps, calls } = createFakeDeps();
    await proxyEndpoint(request("daily_series", "include_bots=1"), deps);
    expect(calls[0].url).toBe(
      "http://tb.test/v0/pipes/daily_series.json?tenant_id=acme&include_bots=1",
    );
  });

  it("serves the overview endpoints and no longer serves kpis", async () => {
    const { deps } = createFakeDeps();
    for (const name of ["visitor_counts", "engagement", "daily_series", "hourly_series", "conversion_summary"]) {
      expect((await proxyEndpoint(request(name), deps)).status).toBe(200);
    }
    expect((await proxyEndpoint(request("kpis"), deps)).status).toBe(404);
  });

  it("forwards the previous-period comparison flag with the window it compares", async () => {
    const { deps, calls } = createFakeDeps();
    await proxyEndpoint(
      request("top_pages", "date_from=2026-11-10&date_to=2026-11-16&include_previous_period=true&compare=previous_period"),
      deps,
    );
    expect(calls[0].url).toBe(
      "http://tb.test/v0/pipes/top_pages.json?date_from=2026-11-10&date_to=2026-11-16&tenant_id=acme&include_previous_period=true&compare_from=2026-11-03&compare_to=2026-11-09",
    );
  });

  it.each([
    "compare_from=2026-11-03",
    "compare_to=2026-11-09",
    "compare_from_at=2026-11-03T05:00:00Z",
    "compare_to_at=2026-11-04T05:00:00Z",
    "compare_from=2026-11-03&compare_to=2026-11-09&compare_from_at=2026-11-03T05:00:00Z",
    "compare_from_at=yesterday",
    "compare_from=2000-01-01'%20OR%201",
  ])("refuses client-made comparison dates (%s) without calling Tinybird", async (legacy) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("top_pages", `date_from=2026-11-10&date_to=2026-11-16&${legacy}`), deps);
    expect(result.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("refuses a legacy comparison on every endpoint, even one that ignores comparing", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("channels", "compare_from=2026-11-03&compare_to=2026-11-03"), deps);
    expect(result.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("refuses a comparison turned on without the choice of what to compare with", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(
      request("top_pages", "date_from=2026-11-10&date_to=2026-11-16&include_previous_period=true"),
      deps,
    );
    expect(result.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("lets include_previous_period=false through without a choice", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(
      request("top_pages", "date_from=2026-11-10&date_to=2026-11-16&include_previous_period=false"),
      deps,
    );
    expect(result.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  describe("the compare choice", () => {
    const sentQuery = (calls: readonly Call[]) => new URL(calls[0].url).searchParams;

    it("turns previous into the explicit days before, and never forwards the choice", async () => {
      const { deps, calls } = createFakeDeps();
      const result = await proxyEndpoint(
        request("top_pages", "date_from=2026-11-10&date_to=2026-11-16&compare=previous_period&include_previous_period=true"),
        deps,
      );
      expect(result.status).toBe(200);
      expect(Object.fromEntries(sentQuery(calls))).toEqual({
        date_from: "2026-11-10",
        date_to: "2026-11-16",
        tenant_id: TENANT,
        include_previous_period: "true",
        compare_from: "2026-11-03",
        compare_to: "2026-11-09",
      });
    });

    it("turns previous_week into the same days a week earlier", async () => {
      const { deps, calls } = createFakeDeps();
      await proxyEndpoint(request("visitor_counts", "date_from=2026-11-10&date_to=2026-11-16&compare=previous_week"), deps);
      expect(sentQuery(calls).get("compare_from")).toBe("2026-11-03");
      expect(sentQuery(calls).get("compare_to")).toBe("2026-11-09");
    });

    it.each([
      ["previous_month", "2026-10-10", "2026-10-16"],
      ["previous_year", "2025-11-10", "2025-11-16"],
    ])("turns %s into the same span a calendar unit earlier", async (choice, from, to) => {
      const { deps, calls } = createFakeDeps();
      await proxyEndpoint(request("visitor_counts", `date_from=2026-11-10&date_to=2026-11-16&compare=${choice}`), deps);
      expect(sentQuery(calls).get("compare_from")).toBe(from);
      expect(sentQuery(calls).get("compare_to")).toBe(to);
    });

    it("turns an exact window into an exact compared window in the request zone", async () => {
      const { deps, calls } = createFakeDeps();
      await proxyEndpoint(
        request(
          "engagement",
          "from_at=2026-11-08T05:00:00Z&to_at=2026-11-09T05:00:00Z&tz=America/New_York&compare=previous_week",
        ),
        deps,
      );
      expect(sentQuery(calls).get("compare_from_at")).toBe("2026-11-01T04:00:00Z");
      expect(sentQuery(calls).get("compare_to_at")).toBe("2026-11-02T04:00:00Z");
      expect(sentQuery(calls).has("compare_from")).toBe(false);
    });

    it("ends an open exact window at the end of the current hour, so both windows are explicit and as long", async () => {
      const { deps, calls } = createFakeDeps({ now: () => new Date("2026-11-18T16:20:00Z") });
      await proxyEndpoint(request("top_pages", "from_at=2026-11-17T17:00:00Z&compare=previous_period"), deps);
      expect(sentQuery(calls).get("to_at")).toBe("2026-11-18T17:00:00Z");
      expect(sentQuery(calls).get("compare_from_at")).toBe("2026-11-16T17:00:00Z");
      expect(sentQuery(calls).get("compare_to_at")).toBe("2026-11-17T17:00:00Z");
    });

    it.each(["", "yesterday", "PREVIOUS", "off", "previous", "last_week", "previous_week,previous_month"])(
      "refuses the unknown compare value %j with a named error",
      async (value) => {
        const { deps, calls } = createFakeDeps();
        const result = await proxyEndpoint(
          request("top_pages", `date_from=2026-11-10&date_to=2026-11-16&compare=${value}`),
          deps,
        );
        expect(result).toEqual({ status: 400, body: { error: "Invalid compare" } });
        expect(calls).toHaveLength(0);
      },
    );

    it.each([
      ["only a start day", "date_from=2026-11-10"],
      ["only an end day", "date_to=2026-11-10"],
      ["no window", ""],
      ["an end instant without a start", "to_at=2026-11-10T00:00:00Z"],
      ["an end before the start", "date_from=2026-11-10&date_to=2026-11-09"],
      ["a day the calendar does not have", "date_from=2026-02-29&date_to=2026-03-02"],
      ["an exact end before the exact start", "from_at=2026-11-11T00:00:00Z&to_at=2026-11-10T00:00:00Z"],
    ])("refuses a window with %s, naming the problem", async (_name, window) => {
      const { deps, calls } = createFakeDeps();
      const result = await proxyEndpoint(request("top_pages", `${window}&compare=previous_period`), deps);
      expect(result).toEqual({ status: 400, body: { error: "compare needs a complete, ordered window" } });
      expect(calls).toHaveLength(0);
    });

    it.each([
      ["from_at", "from_at=nope&to_at=2026-11-11T00:00:00Z"],
      ["to_at", "from_at=2026-11-10T00:00:00Z&to_at=nope"],
    ])("refuses a %s that is not an exact instant", async (key, window) => {
      const { deps, calls } = createFakeDeps();
      const result = await proxyEndpoint(request("top_pages", `${window}&compare=previous_period`), deps);
      expect(result).toEqual({ status: 400, body: { error: `Invalid ${key}` } });
      expect(calls).toHaveLength(0);
    });

    it.each(["2023-02-31T00:00:00Z", "2026-11-10T24:00:00Z"])("refuses the impossible instant %s", async (instant) => {
      const { deps, calls } = createFakeDeps();
      const result = await proxyEndpoint(request("top_pages", `from_at=${instant}&compare=previous_period`), deps);
      expect(result).toEqual({ status: 400, body: { error: "Invalid from_at" } });
      expect(calls).toHaveLength(0);
    });

    it("ends an open window an hour later when now is exactly on the hour", async () => {
      const { deps, calls } = createFakeDeps({ now: () => new Date("2026-11-18T16:00:00Z") });
      await proxyEndpoint(request("top_pages", "from_at=2026-11-17T17:00:00Z&compare=previous_period"), deps);
      expect(sentQuery(calls).get("to_at")).toBe("2026-11-18T17:00:00Z");
      expect(sentQuery(calls).get("compare_from_at")).toBe("2026-11-16T17:00:00Z");
    });

    it("refuses an open window that starts after the end of the current hour", async () => {
      const { deps, calls } = createFakeDeps({ now: () => new Date("2026-11-18T16:20:00Z") });
      const result = await proxyEndpoint(request("top_pages", "from_at=2026-11-18T18:00:00Z&compare=previous_period"), deps);
      expect(result).toEqual({ status: 400, body: { error: "compare needs a complete, ordered window" } });
      expect(calls).toHaveLength(0);
    });

    it("compares an open window with the same local time last week, as long as the window", async () => {
      const { deps, calls } = createFakeDeps({ now: () => new Date("2026-11-18T16:20:00Z") });
      await proxyEndpoint(request("top_pages", "from_at=2026-11-17T17:00:00Z&tz=UTC&compare=previous_week"), deps);
      expect(Object.fromEntries(sentQuery(calls))).toMatchObject({
        from_at: "2026-11-17T17:00:00Z",
        to_at: "2026-11-18T17:00:00Z",
        compare_from_at: "2026-11-10T17:00:00Z",
        compare_to_at: "2026-11-11T17:00:00Z",
      });
    });

    it.each(["compare_from=2026-11-03", "compare_to=2026-11-09", "compare_from_at=2026-11-03T00:00:00Z", "compare_to_at=2026-11-04T00:00:00Z"])(
      "refuses %s given next to the choice",
      async (extra) => {
        const { deps, calls } = createFakeDeps();
        const result = await proxyEndpoint(
          request("top_pages", `date_from=2026-11-10&date_to=2026-11-16&compare=previous_period&${extra}`),
          deps,
        );
        expect(result).toEqual({
          status: 400,
          body: { error: "Comparison dates are worked out by the server; send compare" },
        });
        expect(calls).toHaveLength(0);
      },
    );
  });

  it("pins tenant_id server-side, overriding any client value", async () => {
    const { deps, calls } = createFakeDeps({
      tenantId: "my-tenant",
    });
    await proxyEndpoint(request("domains", "tenant_id=someone-else"), deps);
    await proxyEndpoint(request("top_pages", "domain=a.com"), deps);
    expect(calls[0].url).toBe(
      "http://tb.test/v0/pipes/domains.json?tenant_id=my-tenant",
    );
    expect(calls[1].url).toBe(
      "http://tb.test/v0/pipes/top_pages.json?tenant_id=my-tenant&domain=a.com",
    );
  });

  it.each(ALLOWED_ENDPOINTS.filter((name) => name !== "tenants"))(
    "refuses %s with 400 and never calls Tinybird when no tenant can be determined",
    async (name) => {
      const { deps, calls } = createFakeDeps();
      const result = await proxyEndpoint(untenantedRequest(name, "domain=a.com"), deps);
      expect(result).toEqual({ status: 400, body: { error: "tenant_id is required" } });
      expect(calls).toHaveLength(0);
    },
  );

  it.each(["", "  "])("fails closed with a configuration error when the pinned tenant is blank (%j)", async (blank) => {
    const { deps, calls } = createFakeDeps({ tenantId: blank });
    for (const name of ["top_pages", "tenants", "domains"]) {
      const result = await proxyEndpoint(request(name, "tenant_id=someone-else"), deps);
      expect(result.status).toBe(500);
      expect(result.body).toEqual({ error: "DASHBOARD_TENANT_ID is set but blank" });
    }
    expect(calls).toHaveLength(0);
  });

  it("still answers 401 before reporting a blank pinned tenant", async () => {
    const { deps } = createFakeDeps({ tenantId: "" });
    expect((await proxyEndpoint(request("top_pages", "", false), deps)).status).toBe(401);
  });

  it.each(["tenant_id=", "tenant_id=%20"])("refuses an empty tenant_id (%s) when unpinned", async (query) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(untenantedRequest("top_pages", query), deps);
    expect(result).toEqual({ status: 400, body: { error: "tenant_id is required" } });
    expect(calls).toHaveLength(0);
  });

  it("forwards the visitor cross-filters", async () => {
    const { deps, calls } = createFakeDeps();
    await proxyEndpoint(
      request("top_pages", "location=US&device=mobile-ios&browser=safari"),
      deps,
    );
    expect(calls[0].url).toBe(
      "http://tb.test/v0/pipes/top_pages.json?tenant_id=acme&location=US&device=mobile-ios&browser=safari",
    );
  });

  it("maps upstream failures to 502 without leaking the upstream body", async () => {
    const { deps } = createFakeDeps({
      fetch: async () => new Response("secret internals", { status: 500 }),
    });
    const result = await proxyEndpoint(request("trend"), deps);
    expect(result).toEqual({ status: 502, body: { error: "Upstream error" } });
  });

  it("maps network errors to 502", async () => {
    const { deps } = createFakeDeps({
      fetch: async () => {
        throw new Error("boom");
      },
    });
    expect((await proxyEndpoint(request("trend"), deps)).status).toBe(502);
  });

  it("lists tenants when the deployment is not pinned to one", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(untenantedRequest("tenants"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/tenants.json");
  });

  it("hides the tenants endpoint when the deployment is pinned to a tenant", async () => {
    const { deps, calls } = createFakeDeps({ tenantId: "my-tenant" });
    expect((await proxyEndpoint(untenantedRequest("tenants"), deps)).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("allows the channels endpoint", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("channels", "domain=a.com"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/channels.json?tenant_id=acme&domain=a.com");
  });

  it.each(["next_pages", "previous_pages"])("allows %s and forwards the chosen page", async (endpoint) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request(endpoint, "pathname=%2Fpricing&limit=5"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe(`http://tb.test/v0/pipes/${endpoint}.json?tenant_id=acme&limit=5&pathname=%2Fpricing`);
  });

  it("allows the funnel and forwards its steps as the pipe reads them", async () => {
    const { deps, calls } = createFakeDeps();
    const steps = JSON.stringify([{ path: "/pricing" }, { events: [{ ignore_case: true, op: "starts_with", not: false, values: ["checkout_"] }] }]);
    const result = await proxyEndpoint(request("funnel", new URLSearchParams({ steps, location: "ES" }).toString()), deps);
    expect(result.status).toBe(200);
    const forwarded = new URL(calls[0]?.url ?? "").searchParams;
    expect(forwarded.get("tenant_id")).toBe(TENANT);
    expect(forwarded.get("location")).toBe("ES");
    expect(forwarded.get("steps")).toBe(
      JSON.stringify([{ path: "/pricing" }, { events: [{ op: "starts_with", values: ["checkout_"], not: false, ignore_case: true }] }]),
    );
  });

  it.each([
    ["a single step", JSON.stringify([{ path: "/a" }])],
    ["a malformed list", "[{"],
  ])("refuses a funnel with %s and never calls Tinybird", async (_label, steps) => {
    const { deps, calls } = createFakeDeps();
    expect(await proxyEndpoint(request("funnel", new URLSearchParams({ steps }).toString()), deps)).toEqual({
      status: 400,
      body: { error: "Invalid steps" },
    });
    expect(calls).toHaveLength(0);
  });

  it("refuses a funnel without steps and never calls Tinybird", async () => {
    const { deps, calls } = createFakeDeps();
    expect(await proxyEndpoint(request("funnel", "location=ES"), deps)).toEqual({
      status: 400,
      body: { error: "Missing steps" },
    });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["valid", JSON.stringify([{ path: "/a" }, { path: "/b" }])],
    ["malformed", "[{"],
  ])("leaves %s steps out of a request to any other endpoint", async (_label, steps) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("top_pages", new URLSearchParams({ steps, limit: "5" }).toString()), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/top_pages.json?tenant_id=acme&limit=5");
  });

  describe("a funnel's range", () => {
    const STEPS = JSON.stringify([{ path: "/pricing" }, { path: "/signup" }]);
    const TOO_LONG = { status: 400, body: { error: "A funnel covers at most 366 days; pick a shorter range" } };
    type DomainRow = { readonly domain: string; readonly first_seen: string };
    const withFirstData = (firstSeen: readonly (string | DomainRow)[] | "fails") => {
      const calls: string[] = [];
      const deps: ProxyDeps = {
        tinybird: { host: "http://tb.test", token: "secret-token" },
        now: () => new Date("2026-11-18T10:20:00Z"),
        fetch: async (url) => {
          calls.push(String(url));
          if (String(url).includes("/domains.json"))
            return firstSeen === "fails"
              ? new Response("{}", { status: 500 })
              : new Response(JSON.stringify({ data: firstSeen.map((row) => (typeof row === "string" ? { domain: "a.com", first_seen: row } : row)) }), { status: 200 });
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        },
      };
      return { deps, calls };
    };
    const funnel = (range: string) => request("funnel", `${range}&${new URLSearchParams({ steps: STEPS }).toString()}`);
    const funnelCalls = (calls: readonly string[]) => calls.filter((url) => url.includes("/funnel.json"));

    it("starts All Time at the first day with data, so a young site's whole history fits", async () => {
      const { deps, calls } = withFirstData(["2026-02-11 08:30:00"]);
      const result = await proxyEndpoint(funnel("date_from=1970-01-01&date_to=2026-11-18"), deps);
      expect(result.status).toBe(200);
      expect(funnelCalls(calls)).toHaveLength(1);
      expect(new URL(funnelCalls(calls)[0] ?? "").searchParams.get("date_from")).toBe("2026-02-11");
    });

    it("starts All Time at the first data of the domain the funnel is narrowed to, not an older one beside it", async () => {
      const { deps, calls } = withFirstData([
        { domain: "old.com", first_seen: "2024-05-01 08:30:00" },
        { domain: "new.com", first_seen: "2026-02-11 08:30:00" },
      ]);
      const result = await proxyEndpoint(funnel("date_from=1970-01-01&date_to=2026-11-18&domain=new.com"), deps);
      expect(result.status).toBe(200);
      expect(new URL(funnelCalls(calls)[0] ?? "").searchParams.get("date_from")).toBe("2026-02-11");
    });

    it("compares All Time with the equal stretch before its first data day, so both periods are as long", async () => {
      const { deps, calls } = withFirstData(["2026-02-11 08:30:00"]);
      const result = await proxyEndpoint(funnel("date_from=1970-01-01&date_to=2026-11-18&compare=previous_period&include_previous_period=true"), deps);
      expect(result.status).toBe(200);
      const forwarded = new URL(funnelCalls(calls)[0] ?? "").searchParams;
      expect([forwarded.get("date_from"), forwarded.get("date_to"), forwarded.get("compare_from"), forwarded.get("compare_to")]).toEqual([
        "2026-02-11",
        "2026-11-18",
        "2025-05-06",
        "2026-02-10",
      ]);
    });

    it("refuses a history longer than 366 days with a message the report can show, and never asks for the funnel", async () => {
      const { deps, calls } = withFirstData(["2024-05-01 08:30:00"]);
      expect(await proxyEndpoint(funnel("date_from=1970-01-01&date_to=2026-11-18"), deps)).toEqual(TOO_LONG);
      expect(funnelCalls(calls)).toHaveLength(0);
    });

    it("refuses All Time when the first day cannot be found", async () => {
      const { deps, calls } = withFirstData("fails");
      expect(await proxyEndpoint(funnel("date_from=1970-01-01&date_to=2026-11-18"), deps)).toEqual(TOO_LONG);
      expect(funnelCalls(calls)).toHaveLength(0);
    });

    it("takes 366 days and refuses 367", async () => {
      const { deps } = withFirstData([]);
      expect((await proxyEndpoint(funnel("date_from=2025-11-18&date_to=2026-11-18"), deps)).status).toBe(200);
      expect(await proxyEndpoint(funnel("date_from=2025-11-17&date_to=2026-11-18"), deps)).toEqual(TOO_LONG);
    });

    it.each([
      ["date_from", "date_from=2010-1-1&date_to=2026-11-18"],
      ["date_from", "date_from=2026-02-30&date_to=2026-11-18"],
      ["date_to", "date_from=2026-11-01&date_to=tomorrow"],
    ])("refuses a malformed %s with a 400 and never asks for the funnel (%s)", async (key, range) => {
      const { deps, calls } = withFirstData([]);
      expect(await proxyEndpoint(funnel(range), deps)).toEqual({ status: 400, body: { error: `Invalid ${key}` } });
      expect(funnelCalls(calls)).toHaveLength(0);
    });

    it.each(["1999-02-31", "", "0x"])(
      "refuses a malformed date_from before any data (%j) instead of moving it to the first data day, and never looks the first day up",
      async (from) => {
        const { deps, calls } = withFirstData(["2026-02-11 08:30:00"]);
        expect(await proxyEndpoint(funnel(`date_from=${from}&date_to=2026-11-18`), deps)).toEqual({ status: 400, body: { error: "Invalid date_from" } });
        expect(calls).toHaveLength(0);
      },
    );

    it("refuses a compared series whose malformed date_from comes before any data, as it did before All Time moved", async () => {
      const { deps, calls } = withFirstData(["2026-02-11 08:30:00"]);
      expect(await proxyEndpoint(request("daily_series", "date_from=1999-02-31&date_to=2026-11-18&compare=previous_period"), deps)).toEqual({
        status: 400,
        body: { error: "compare needs a complete, ordered window" },
      });
      expect(calls).toHaveLength(0);
    });

    it("measures a missing date_to as today, so a long one-sided range is refused", async () => {
      const { deps, calls } = withFirstData([]);
      expect(await proxyEndpoint(funnel("date_from=2025-11-17"), deps)).toEqual(TOO_LONG);
      expect(funnelCalls(calls)).toHaveLength(0);
      expect((await proxyEndpoint(funnel("date_from=2025-11-18"), deps)).status).toBe(200);
    });

    it("measures a missing date_from as six days before today, as the pipe does, so a far-off end is refused", async () => {
      const { deps, calls } = withFirstData([]);
      expect(await proxyEndpoint(funnel("date_to=2027-12-01"), deps)).toEqual(TOO_LONG);
      expect(funnelCalls(calls)).toHaveLength(0);
      expect((await proxyEndpoint(funnel("date_to=2027-11-12"), deps)).status).toBe(200);
    });

    it("measures a missing date_to as today in UTC, as the pipe does, whatever the viewer's time zone", async () => {
      const { deps } = withFirstData([]);
      expect((await proxyEndpoint(funnel("date_from=2025-11-18&tz=Pacific/Kiritimati"), deps)).status).toBe(200);
      expect(await proxyEndpoint(funnel("date_from=2025-11-17&tz=Pacific/Kiritimati"), deps)).toEqual(TOO_LONG);
    });

    it("sends the pipe the end it measured for an open exact window, so the hour turning in between cannot stretch it", async () => {
      const { deps, calls } = withFirstData([]);
      expect((await proxyEndpoint(funnel("from_at=2025-11-17T11:00:00Z"), deps)).status).toBe(200);
      expect(new URL(funnelCalls(calls)[0] ?? "").searchParams.get("to_at")).toBe("2026-11-18T11:00:00Z");
    });

    it("measures an exact window in time, filling a missing end with the end of the current hour", async () => {
      const { deps } = withFirstData([]);
      expect((await proxyEndpoint(funnel("from_at=2025-11-17T11:00:00Z&to_at=2026-11-18T11:00:00Z"), deps)).status).toBe(200);
      expect(await proxyEndpoint(funnel("from_at=2025-11-17T10:00:00Z&to_at=2026-11-18T11:00:00Z"), deps)).toEqual(TOO_LONG);
      expect((await proxyEndpoint(funnel("from_at=2025-11-17T11:00:00Z"), deps)).status).toBe(200);
      expect(await proxyEndpoint(funnel("from_at=2025-11-17T10:00:00Z"), deps)).toEqual(TOO_LONG);
    });
  });

  it("rejects a chosen page longer than 1000 characters and accepts one of exactly 1000", async () => {
    const { deps } = createFakeDeps();
    expect(await proxyEndpoint(request("next_pages", `pathname=/${"a".repeat(1000)}`), deps)).toEqual({
      status: 400,
      body: { error: "Invalid pathname" },
    });
    expect((await proxyEndpoint(request("next_pages", `pathname=/${"a".repeat(999)}`), deps)).status).toBe(200);
  });

  it.each(["entry_pages", "exit_pages"])("allows %s and forwards the comparison", async (endpoint) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request(endpoint, "date_from=2026-11-10&date_to=2026-11-16&include_previous_period=true&compare=previous_period&limit=5"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe(
      `http://tb.test/v0/pipes/${endpoint}.json?date_from=2026-11-10&date_to=2026-11-16&tenant_id=acme&limit=5&include_previous_period=true&compare_from=2026-11-03&compare_to=2026-11-09`,
    );
  });

  it("allows the campaigns endpoint and forwards its dimensions and search", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("campaigns", "dimensions=source%2Cmedium&search=spring&skip=10&limit=5"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe(
      "http://tb.test/v0/pipes/campaigns.json?tenant_id=acme&limit=5&skip=10&dimensions=source%2Cmedium&search=spring",
    );
  });

  it.each(["0", "1001", "-1", "abc", "1.5", "99999999999"])("rejects limit=%s with 400 and never calls Tinybird", async (limit) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("campaigns", `limit=${limit}`), deps);
    expect(result).toEqual({ status: 400, body: { error: "Invalid limit" } });
    expect(calls).toHaveLength(0);
  });

  it.each(["1", "50", "1000"])("accepts limit=%s", async (limit) => {
    const { deps } = createFakeDeps();
    expect((await proxyEndpoint(request("campaigns", `limit=${limit}`), deps)).status).toBe(200);
  });

  it.each(["-1", "abc", "1.5", "99999999"])("rejects skip=%s with 400", async (skip) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("campaigns", `skip=${skip}`), deps);
    expect(result).toEqual({ status: 400, body: { error: "Invalid skip" } });
    expect(calls).toHaveLength(0);
  });

  it("rejects a search over 200 characters and accepts one of exactly 200", async () => {
    const { deps, calls } = createFakeDeps();
    expect(await proxyEndpoint(request("campaigns", `search=${"a".repeat(201)}`), deps)).toEqual({
      status: 400,
      body: { error: "Invalid search" },
    });
    expect(calls).toHaveLength(0);
    expect((await proxyEndpoint(request("campaigns", `search=${"a".repeat(200)}`), deps)).status).toBe(200);
  });

  it("forwards a valid goal_path to conversions", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("conversions", "goal_path=/thanks"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/conversions.json?tenant_id=acme&goal_path=%2Fthanks");
  });

  it("rejects an invalid goal_path with 400 and never calls Tinybird", async () => {
    const { deps, calls } = createFakeDeps();
    for (const bad of ["thanks", "/a%20b", "/a?x=1", "/a#b", `/${"x".repeat(200)}`]) {
      const query = new URLSearchParams({ goal_path: bad }).toString();
      expect((await proxyEndpoint(request("conversions", query), deps)).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("forwards a valid goal_event to conversions", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("conversions", "goal_event=signup_completed"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/conversions.json?tenant_id=acme&goal_event=signup_completed");
  });

  it("rejects an invalid goal_event with 400 and never calls Tinybird", async () => {
    const { deps, calls } = createFakeDeps();
    for (const bad of ["a b", "x'; --", "a".repeat(101)]) {
      const query = new URLSearchParams({ goal_event: bad }).toString();
      expect((await proxyEndpoint(request("conversions", query), deps)).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("does not forward the retired goal_event_pattern", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("conversions", new URLSearchParams({ goal_event_pattern: "signup_.*" }).toString()), deps);
    expect(calls.every((call) => !call.url.includes("goal_event_pattern"))).toBe(true);
    expect(result.status === 400 || calls.length === 1).toBe(true);
  });

  const match = (overrides: Record<string, unknown> = {}) =>
    JSON.stringify([{ op: "starts_with", values: ["signup_", "register_"], not: false, ignore_case: true, ...overrides }]);

  it("forwards the validated conditions, not the text it was sent", async () => {
    const { deps, calls } = createFakeDeps();
    const twoValues = '[{"op":"equals","values":[null],"not":true,"ignore_case":false,"values":["a"]}]';
    const result = await proxyEndpoint(request("conversions", new URLSearchParams({ goal_event_match: twoValues }).toString()), deps);
    expect(result.status).toBe(200);
    expect(new URL(calls[0]?.url ?? "").searchParams.get("goal_event_match")).toBe(
      '[{"op":"equals","values":["a"],"not":true,"ignore_case":false}]',
    );
  });

  it("forwards a valid goal_event_match to conversions untouched", async () => {
    const { deps, calls } = createFakeDeps();
    const raw = match();
    const result = await proxyEndpoint(request("conversions", new URLSearchParams({ goal_event_match: raw }).toString()), deps);
    expect(result.status).toBe(200);
    expect(new URL(calls[0]?.url ?? "").searchParams.get("goal_event_match")).toBe(raw);
  });

  it.each([
    ["not JSON", "{"],
    ["an empty list", "[]"],
    ["a regex operator", match({ op: "regex" })],
    ["a quote in a value", match({ values: ["a'b"] })],
    ["a space in a value", match({ values: ["a b"] })],
    ["a missing flag", JSON.stringify([{ op: "equals", values: ["a"], not: false }])],
    ["an empty value", match({ values: [""] })],
    ["too many values", match({ values: Array.from({ length: 11 }, (_, i) => `e${i}`) })],
    ["a parameter over the cap", `[${"{},".repeat(400)}{}]`],
  ])("rejects a goal_event_match with %s with 400 and never calls Tinybird", async (_label, bad) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("conversions", new URLSearchParams({ goal_event_match: bad }).toString()), deps);
    expect(result.status).toBe(400);
    expect(result.body).toEqual({ error: "Invalid goal_event_match" });
    expect(calls).toHaveLength(0);
  });

  it.each(["session", "visitor", "page_view", "none"])("forwards goal_denominator %s to conversions", async (choice) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("conversion_summary", `goal_path=/thanks&goal_denominator=${choice}`), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe(`http://tb.test/v0/pipes/conversion_summary.json?tenant_id=acme&goal_path=%2Fthanks&goal_denominator=${choice}`);
  });

  it("rejects an unknown goal_denominator with 400 and never calls Tinybird", async () => {
    const { deps, calls } = createFakeDeps();
    for (const bad of ["sessions", "", "SESSION", "1; DROP", "visitor,none"]) {
      const query = new URLSearchParams({ goal_path: "/thanks", goal_denominator: bad }).toString();
      const result = await proxyEndpoint(request("conversions", query), deps);
      expect(result.status).toBe(400);
      expect(result.body).toEqual({ error: "Invalid goal_denominator" });
    }
    expect(calls).toHaveLength(0);
  });

  it("forwards a valid tz to the endpoint", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("visitor_counts", "tz=America%2FNew_York"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/visitor_counts.json?tenant_id=acme&tz=America%2FNew_York");
  });

  it("rejects an invalid tz with 400 and never calls Tinybird", async () => {
    const { deps, calls } = createFakeDeps();
    for (const bad of ["Not/AZone", "x'; --", "New York"]) {
      const query = new URLSearchParams({ tz: bad }).toString();
      expect((await proxyEndpoint(request("visitor_counts", query), deps)).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  describe("a daily series that starts before the first data", () => {
    it("asks for the first day with the pinned tenant, whatever the client sent", async () => {
      const calls: string[] = [];
      const deps: ProxyDeps = {
        tinybird: { host: "http://tb.test", token: "x" },
        tenantId: "my-tenant",
        fetch: async (url) => {
          calls.push(String(url));
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        },
      };
      await proxyEndpoint(request("daily_series", "date_from=1970-01-01&date_to=2026-11-18&tenant_id=someone-else"), deps);
      expect(calls[0]).toBe("http://tb.test/v0/pipes/domains.json?tenant_id=my-tenant");
      expect(calls.every((url) => !url.includes("someone-else"))).toBe(true);
    });

    const withDomains = (firstSeen: readonly string[]) => {
      const calls: string[] = [];
      const deps: ProxyDeps = {
        tinybird: { host: "http://tb.test", token: "secret-token" },
        fetch: async (url) => {
          calls.push(String(url));
          const body = String(url).includes("/domains.json")
            ? { data: firstSeen.map((first_seen) => ({ domain: "a.com", first_seen })) }
            : { data: [] };
          return new Response(JSON.stringify(body), { status: 200 });
        },
      };
      return { deps, calls };
    };

    it("starts at the earliest day with data instead of filling the empty years", async () => {
      const { deps, calls } = withDomains(["2026-03-05 10:00:00", "2026-02-11 08:30:00"]);
      await proxyEndpoint(request("daily_series", "date_from=1970-01-01&date_to=2026-11-18&tenant_id=t"), deps);
      expect(calls.at(-1)).toContain("date_from=2026-02-11");
      expect(calls[0]).toBe("http://tb.test/v0/pipes/domains.json?tenant_id=t");
    });

    it("starts the daily engagement series at the earliest day with data too", async () => {
      const { deps, calls } = withDomains(["2026-02-11 08:30:00"]);
      await proxyEndpoint(request("daily_engagement_series", "date_from=1970-01-01&date_to=2026-11-18"), deps);
      expect(calls.at(-1)).toContain("daily_engagement_series.json");
      expect(calls.at(-1)).toContain("date_from=2026-02-11");
    });

    it("reads the first day on the clock of the viewer's zone", async () => {
      const { deps, calls } = withDomains(["2026-02-11 02:00:00"]);
      await proxyEndpoint(
        request("daily_series", "date_from=1970-01-01&date_to=2026-11-18&tz=America%2FNew_York"),
        deps,
      );
      expect(calls.at(-1)).toContain("date_from=2026-02-10");
    });

    it("leaves a start that is already after the first data alone, without asking for the domains", async () => {
      const { deps, calls } = withDomains(["2026-02-11 08:30:00"]);
      await proxyEndpoint(request("daily_series", "date_from=2026-06-01&date_to=2026-06-30"), deps);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain("date_from=2026-06-01");
    });

    it("keeps the requested start when there is no data to find", async () => {
      const { deps, calls } = withDomains([]);
      await proxyEndpoint(request("daily_series", "date_from=1970-01-01&date_to=2026-11-18"), deps);
      expect(calls.at(-1)).toContain("date_from=1970-01-01");
    });

    it("leaves other endpoints alone", async () => {
      const { deps, calls } = withDomains(["2026-02-11 08:30:00"]);
      await proxyEndpoint(request("visitor_counts", "date_from=1970-01-01&date_to=2026-11-18"), deps);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain("date_from=1970-01-01");
    });
  });

  it("forwards an ISO 8601 window to the hourly series", async () => {
    const { deps, calls } = createFakeDeps();
    const query = new URLSearchParams({ from_at: "2026-11-10T05:00:00Z", to_at: "2026-11-11T05:00:00Z" }).toString();
    const result = await proxyEndpoint(request("hourly_series", query), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe(
      "http://tb.test/v0/pipes/hourly_series.json?tenant_id=acme&from_at=2026-11-10T05%3A00%3A00Z&to_at=2026-11-11T05%3A00%3A00Z",
    );
  });

  it("accepts an ISO 8601 instant with an offset", async () => {
    const { deps } = createFakeDeps();
    const query = new URLSearchParams({ from_at: "2026-11-10T00:00:00-05:00" }).toString();
    expect((await proxyEndpoint(request("hourly_series", query), deps)).status).toBe(200);
  });

  it("rejects a malformed ISO 8601 window with 400 and never calls Tinybird", async () => {
    const { deps, calls } = createFakeDeps();
    for (const bad of ["tomorrow", "2026-11-10", "2026-11-10 05:00:00", "2026-11-10T05:00:00Z'; --"]) {
      const query = new URLSearchParams({ from_at: bad }).toString();
      expect((await proxyEndpoint(request("hourly_series", query), deps)).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("forwards the bucket size to the hourly series", async () => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request("hourly_series", "bucket_hours=4"), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/hourly_series.json?tenant_id=acme&bucket_hours=4");
  });

  it("rejects a bucket size that is not a whole number of hours from 1 to 24, never calling Tinybird", async () => {
    const { deps, calls } = createFakeDeps();
    for (const bad of ["0", "25", "-1", "1.5", "four", "4; DROP"]) {
      const query = new URLSearchParams({ bucket_hours: bad }).toString();
      expect((await proxyEndpoint(request("hourly_series", query), deps)).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("ignores a caller tenant_id for conversions when pinned", async () => {
    const { deps, calls } = createFakeDeps({ tenantId: "my-tenant" });
    await proxyEndpoint(request("conversions", "tenant_id=someone-else&goal_path=/thanks"), deps);
    expect(calls[0]?.url).toBe(
      "http://tb.test/v0/pipes/conversions.json?tenant_id=my-tenant&goal_path=%2Fthanks",
    );
  });
});
