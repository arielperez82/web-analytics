import { describe, expect, it } from "vitest";

import { upToDateWorkspace } from "@/test/up-to-date-workspace";

import { ALLOWED_ENDPOINTS, type ProxyDeps, proxyEndpoint } from "./endpoint-proxy";

type Call = { readonly url: string; readonly authorization: string | null };

const createFakeDeps = (
  overrides: Partial<ProxyDeps> = {},
): { readonly deps: ProxyDeps; readonly calls: Call[] } => {
  const calls: Call[] = [];
  const deps: ProxyDeps = {
    tinybird: { host: "http://tb.test", token: "secret-token" },
    filtersOf: upToDateWorkspace,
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
  it("follows no redirect with the token, and answers one as a failure", async () => {
    const asked: (RequestInit | undefined)[] = [];
    const { deps } = createFakeDeps({
      fetch: async (_url, init) => {
        asked.push(init);
        return new Response(null, { status: 302, headers: { Location: "https://evil.test" } });
      },
    });

    expect((await proxyEndpoint(request("top_pages"), deps)).status).toBe(502);
    expect(asked.map((init) => init?.redirect)).toEqual(["manual"]);
  });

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
    expect(calls[0]?.url).toBe(
      "http://tb.test/v0/pipes/visitor_counts.json?date_from=2026-01-01&date_to=2026-01-31&tenant_id=acme",
    );
  });

  it("does not forward a single-metric choice to the series pipes", async () => {
    const { deps, calls } = createFakeDeps();
    await proxyEndpoint(request("daily_series", "metric=known&include_bots=1"), deps);
    expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/daily_series.json?tenant_id=acme&include_bots=1");
  });

  it("forwards the include-bots switch", async () => {
    const { deps, calls } = createFakeDeps();
    await proxyEndpoint(request("daily_series", "include_bots=1"), deps);
    expect(calls[0]?.url).toBe(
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

  it("forwards the previous-period comparison flag with the comparison it names", async () => {
    const { deps, calls } = createFakeDeps();
    await proxyEndpoint(
      request("top_pages", "date_from=2026-11-10&date_to=2026-11-16&include_previous_period=true&compare=previous_period"),
      deps,
    );
    expect(calls[0]?.url).toBe(
      "http://tb.test/v0/pipes/top_pages.json?date_from=2026-11-10&date_to=2026-11-16&tenant_id=acme&include_previous_period=true&compare=previous_period",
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
    const sentQuery = (calls: readonly Call[]) => new URL(calls[0]?.url ?? "").searchParams;

    it.each(["previous_period", "previous_week", "previous_month", "previous_year"])(
      "forwards %s as sent, for the pipe to work out the window it names",
      async (choice) => {
        const { deps, calls } = createFakeDeps();
        const result = await proxyEndpoint(request("visitor_counts", `date_from=2026-11-10&date_to=2026-11-16&compare=${choice}`), deps);
        expect(result.status).toBe(200);
        expect(Object.fromEntries(sentQuery(calls))).toEqual({
          date_from: "2026-11-10",
          date_to: "2026-11-16",
          tenant_id: TENANT,
          compare: choice,
        });
      },
    );

    it("leaves an open exact window open, so the pipe closes it on its own clock", async () => {
      const { deps, calls } = createFakeDeps();
      await proxyEndpoint(request("top_pages", "from_at=2026-11-17T17:00:00Z&tz=UTC&compare=previous_week"), deps);
      expect(Object.fromEntries(sentQuery(calls))).toEqual({ from_at: "2026-11-17T17:00:00Z", tz: "UTC", tenant_id: TENANT, compare: "previous_week" });
    });

    it("carries the instant taken as now, so the pipe closes an open window on it", async () => {
      const { deps, calls } = createFakeDeps();
      await proxyEndpoint(request("hourly_series", "from_at=2026-11-17T17:00:00Z&as_of=2026-11-17T20:30:00Z"), deps);
      expect(Object.fromEntries(sentQuery(calls))).toEqual({ from_at: "2026-11-17T17:00:00Z", as_of: "2026-11-17T20:30:00Z", tenant_id: TENANT });
    });

    it.each([
      ["only a start day", "date_from=2026-11-10"],
      ["an end before the start", "date_from=2026-11-10&date_to=2026-11-09"],
      ["an exact end before the exact start", "from_at=2026-11-11T00:00:00Z&to_at=2026-11-10T00:00:00Z"],
    ])("leaves a window with %s for the pipe to judge", async (_name, window) => {
      const { deps, calls } = createFakeDeps();
      expect((await proxyEndpoint(request("top_pages", `${window}&compare=previous_period`), deps)).status).toBe(200);
      expect(calls).toHaveLength(1);
    });

    const refusing = (error: string) =>
      createFakeDeps({ fetch: async () => new Response(JSON.stringify({ error: `[Error] ${error}: while executing 'FUNCTION throwIf(...)'` }), { status: 400 }) });

    it("passes on the pipe's refusal of a comparison as a 400 with only its message", async () => {
      const message = "The compared period would start before 1970";
      const { deps } = refusing(message);
      expect(await proxyEndpoint(request("top_pages", "date_from=1970-01-02&date_to=1970-01-03&compare=previous_period"), deps)).toEqual({
        status: 400,
        body: { error: message },
      });
    });

    it.each([
      ["visitor_counts", "date_from=2026-11-10&date_to=2026-11-09"],
      ["daily_series", "date_from=2026-11-10&date_to=2026-11-09"],
      ["top_pages", "from_at=2026-11-11T00:00:00Z&to_at=2026-11-10T00:00:00Z"],
      ["web_vitals_timeseries", "date_from=2026-11-10&date_to=2026-11-09"],
      ["hourly_series", "date_from=2026-11-10&date_to=2026-11-09"],
    ])("passes on %s refusing a range that ends before it starts as a 400 with only its message", async (name, range) => {
      const message = "The range must end after it starts";
      const { deps } = refusing(message);
      expect(await proxyEndpoint(request(name, range), deps)).toEqual({ status: 400, body: { error: message } });
    });

    it.each(["hourly_series", "hourly_engagement_series", "top_pages"])(
      "passes on %s refusing an end instant without a start as a 400 with only its message",
      async (name) => {
        const message = "to_at ends an exact window, so it needs from_at";
        const { deps } = refusing(message);
        expect(await proxyEndpoint(request(name, "to_at=2026-11-17T00:00:00Z"), deps)).toEqual({
          status: 400,
          body: { error: message },
        });
      },
    );

    it("keeps the refusal of an end instant without a start as a plain upstream error when a start was sent", async () => {
      const { deps } = refusing("to_at ends an exact window, so it needs from_at");
      expect(
        await proxyEndpoint(request("hourly_series", "from_at=2026-11-16T00:00:00Z&to_at=2026-11-17T00:00:00Z"), deps),
      ).toEqual({ status: 502, body: { error: "Upstream error" } });
    });

    it("keeps a comparison refusal from a request that did not compare as a plain upstream error", async () => {
      const { deps } = refusing("The compared period would start before 1970");
      expect(await proxyEndpoint(request("top_pages", "date_from=1970-01-02&date_to=1970-01-03"), deps)).toEqual({
        status: 502,
        body: { error: "Upstream error" },
      });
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
      ["from_at", "from_at=nope&to_at=2026-11-11T00:00:00Z"],
      ["to_at", "from_at=2026-11-10T00:00:00Z&to_at=nope"],
      ["as_of", "from_at=2026-11-10T00:00:00Z&as_of=nope"],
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
    expect(calls[0]?.url).toBe(
      "http://tb.test/v0/pipes/domains.json?tenant_id=my-tenant",
    );
    expect(calls[1]?.url).toBe(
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
    expect(calls[0]?.url).toBe(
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

  it.each([
    ["channels", "domain=a.com", "tenant_id=acme&domain=a.com"],
    ["next_pages", "pathname=%2Fpricing&limit=5", "tenant_id=acme&limit=5&pathname=%2Fpricing"],
    ["previous_pages", "pathname=%2Fpricing&limit=5", "tenant_id=acme&limit=5&pathname=%2Fpricing"],
    ["paths_to_page", "pathname=%2Fpricing&page=%2Fpricing&depth=4&limit=10", "tenant_id=acme&limit=10&pathname=%2Fpricing&page=%2Fpricing&depth=4"],
    ["paths_from_page", "pathname=%2Fpricing&depth=2&limit=10", "tenant_id=acme&limit=10&pathname=%2Fpricing&depth=2"],
    ["entry_pages", "date_from=2026-11-10&date_to=2026-11-16&include_previous_period=true&compare=previous_period&limit=5", "date_from=2026-11-10&date_to=2026-11-16&tenant_id=acme&limit=5&include_previous_period=true&compare=previous_period"],
    ["exit_pages", "date_from=2026-11-10&date_to=2026-11-16&include_previous_period=true&compare=previous_period&limit=5", "date_from=2026-11-10&date_to=2026-11-16&tenant_id=acme&limit=5&include_previous_period=true&compare=previous_period"],
    [
      "campaigns",
      "dimensions=source%2Cmedium&search=spring&skip=10&limit=5",
      "tenant_id=acme&limit=5&skip=10&dimensions=source%2Cmedium&search=spring",
    ],
    ["seen_page_paths", "domain=a.com&search=%2Fpri&limit=10", "tenant_id=acme&domain=a.com&limit=10&search=%2Fpri"],
    ["seen_event_names", "domain=a.com&search=sign&limit=10", "tenant_id=acme&domain=a.com&limit=10&search=sign"],
  ])("allows %s and forwards what it reads: %s", async (endpoint, query, forwarded) => {
    const { deps, calls } = createFakeDeps();
    const result = await proxyEndpoint(request(endpoint, query), deps);
    expect(result.status).toBe(200);
    expect(calls[0]?.url).toBe(`http://tb.test/v0/pipes/${endpoint}.json?${forwarded}`);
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
    const recorded = () => {
      const calls: string[] = [];
      const deps: ProxyDeps = {
        tinybird: { host: "http://tb.test", token: "[REDACTED:API key param]" },
        filtersOf: upToDateWorkspace,
        fetch: async (url) => {
          calls.push(String(url));
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        },
      };
      return { deps, calls };
    };
    const funnel = (range: string) => request("funnel", `${range}&${new URLSearchParams({ steps: STEPS }).toString()}`);
    const funnelCalls = (calls: readonly string[]) => calls.filter((url) => url.includes("/funnel.json"));

    it.each([
      ["date_from", "date_from=1999-02-31&date_to=2026-11-18"],
      ["date_from", "date_from=&date_to=2026-11-18"],
      ["date_from", "date_from=0x&date_to=2026-11-18"],
      ["date_from", "date_from=2026-02-30&date_to=2026-11-18"],
      ["date_to", "date_from=2026-11-01&date_to=tomorrow"],
    ])("refuses a funnel with a malformed %s, before asking the pipe (%s)", async (key, range) => {
      const { deps, calls } = recorded();
      expect(await proxyEndpoint(funnel(range), deps)).toEqual({ status: 400, body: { error: `Invalid ${key}` } });
      expect(calls).toHaveLength(0);
    });

    it("refuses a compared series whose malformed date_from comes before any data, without asking the pipe", async () => {
      const { deps, calls } = recorded();
      expect(await proxyEndpoint(request("daily_series", "date_from=1999-02-31&date_to=2026-11-18&compare=previous_period"), deps)).toEqual({
        status: 400,
        body: { error: "Invalid date_from" },
      });
      expect(calls).toHaveLength(0);
    });

    const refusedBy = (status: number, body: string): ProxyDeps => ({
      tinybird: { host: "http://tb.test", token: "secret-token" },
      filtersOf: upToDateWorkspace,
      fetch: async () => new Response(body, { status }),
    });
    const refusedWith = (status: number, error: unknown): ProxyDeps => refusedBy(status, JSON.stringify({ error }));

    it.each([
      ["A funnel covers at most 366 days", "[Error] A funnel covers at most 366 days: while executing 'FUNCTION throwIf(greater(dateDiff('day', current_start_at, current_end_at)), 366))'. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO)"],
      [
        "steps must be a list of 2 to 8 steps, each exactly one of a path, an event or a list of event conditions, with no step repeating the one before",
        "[Error] steps must be a list of 2 to 8 steps, each exactly one of a path, an event or a list of event conditions, with no step repeating the one before: while executing 'FUNCTION throwIf(...)'",
      ],
    ])("passes on the pipe's own refusal as a 400 with only its message: %s", async (message, upstream) => {
      expect(await proxyEndpoint(funnel("date_from=2025-11-17&date_to=2026-11-18"), refusedWith(400, upstream))).toEqual({ status: 400, body: { error: message } });
    });

    it.each([
      ["right before the error code", "[Error] A funnel covers at most 366 days(FUNCTION_THROW_IF_VALUE_IS_NON_ZERO) (query_id=01M96FP7KDJWZXSJ91KC96FNVV)"],
      ["right before the thrown value", "[Error] A funnel covers at most 366 days.. UInt8 : 1'. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO)"],
      ["as the whole error", "[Error] A funnel covers at most 366 days"],
    ])("passes on the pipe's own refusal when its message ends %s", async (_label, upstream) => {
      expect(await proxyEndpoint(funnel("date_from=2025-11-17&date_to=2026-11-18"), refusedWith(400, upstream))).toEqual({
        status: 400,
        body: { error: "A funnel covers at most 366 days" },
      });
    });

    it.each([
      ["an unknown refusal", 400, "[Error] Missing columns: 'secret_column' while processing query: SELECT ..."],
      ["a known message in a server failure", 500, "[Error] A funnel covers at most 366 days"],
      ["a known message that is not a string", 400, ["A funnel covers at most 366 days"]],
      ["a known message in another client error", 422, "[Error] A funnel covers at most 366 days"],
      ["a known message quoted inside another refusal", 400, "[Error] Cannot parse 'A funnel covers at most 366 days' as a date"],
      ["a known message running on into a longer one", 400, "[Error] A funnel covers at most 366 days0 (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO)"],
      ["a known message running on in words", 400, "[Error] A funnel covers at most 366 days and its steps: while executing"],
    ])("keeps %s from the pipe as a plain upstream error, so no query text reaches the browser", async (_label, status, upstream) => {
      expect(await proxyEndpoint(funnel("date_from=2026-11-12&date_to=2026-11-18"), refusedWith(status, upstream))).toEqual({ status: 502, body: { error: "Upstream error" } });
    });

    it("leaves an open exact window open, so the pipe closes it on its own clock", async () => {
      const { deps, calls } = recorded();
      expect((await proxyEndpoint(funnel("from_at=2025-11-17T11:00:00Z"), deps)).status).toBe(200);
      expect(new URL(funnelCalls(calls)[0] ?? "").searchParams.has("to_at")).toBe(false);
    });

    it("keeps a refusal that is not JSON as a plain upstream error, even when it holds a known message", async () => {
      expect(await proxyEndpoint(funnel("date_from=2026-11-12&date_to=2026-11-18"), refusedBy(400, "<html>A funnel covers at most 366 days</html>"))).toEqual({ status: 502, body: { error: "Upstream error" } });
    });

    it("passes on a funnel refusal only from the funnel pipe, so another pipe echoing the words stays a plain upstream error", async () => {
      expect(await proxyEndpoint(request("top_pages", "search=A funnel covers at most 366 days"), refusedWith(400, "[Error] bad search 'A funnel covers at most 366 days'"))).toEqual({
        status: 502,
        body: { error: "Upstream error" },
      });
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

  it.each(["visitor_counts", "engagement", "top_sources", "channels", "conversion_summary", "web_vitals_current"])(
    "forwards a page in context to %s",
    async (endpoint) => {
      const { deps, calls } = createFakeDeps();
      expect((await proxyEndpoint(request(endpoint, "page=%2Fpricing%2F"), deps)).status).toBe(200);
      expect(new URL(calls[0]?.url ?? "").searchParams.get("page")).toBe("/pricing/");
    },
  );

  it.each([
    ["one that is not a path", "pricing"],
    ["an empty one", ""],
    ["one longer than 1000 characters", `/${"a".repeat(1000)}`],
  ])("refuses %s as the page in context and never calls Tinybird", async (_label, page) => {
    const { deps, calls } = createFakeDeps();
    expect(await proxyEndpoint(request("engagement", new URLSearchParams({ page }).toString()), deps)).toEqual({
      status: 400,
      body: { error: "Invalid page" },
    });
    expect(calls).toHaveLength(0);
  });

  it("accepts a page in context of exactly 1000 characters", async () => {
    const { deps } = createFakeDeps();
    expect((await proxyEndpoint(request("engagement", `page=/${"a".repeat(999)}`), deps)).status).toBe(200);
  });

  it.each([
    ["source", "google.com", "visitor_counts"],
    ["channel", "Organic Search", "daily_series"],
    ["campaign", "50%off", "funnel"],
  ])("forwards a %s filter as sent: %s to %s", async (key, value, endpoint) => {
    const { deps, calls } = createFakeDeps();
    const steps = JSON.stringify([{ path: "/a" }, { path: "/b" }]);
    const query = new URLSearchParams({ [key]: value, ...(endpoint === "funnel" ? { steps } : {}) });

    expect((await proxyEndpoint(request(endpoint, query.toString()), deps)).status).toBe(200);
    expect(new URL(calls[0]?.url ?? "").searchParams.get(key)).toBe(value);
  });

  it.each([
    ["source", ""],
    ["channel", ""],
    ["campaign", "a".repeat(1001)],
    ["source", "a".repeat(1001)],
  ])("refuses an empty or overlong %s filter and never calls Tinybird", async (key, value) => {
    const { deps, calls } = createFakeDeps();
    expect(await proxyEndpoint(request("engagement", new URLSearchParams({ [key]: value }).toString()), deps)).toEqual({
      status: 400,
      body: { error: `Invalid ${key}` },
    });
    expect(calls).toHaveLength(0);
  });

  it("accepts a campaign filter of exactly 1000 characters", async () => {
    const { deps } = createFakeDeps();
    expect((await proxyEndpoint(request("engagement", `campaign=${"a".repeat(1000)}`), deps)).status).toBe(200);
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

  it.each([
    ["daily_series", ""],
    ["daily_engagement_series", ""],
    ["funnel", `&${new URLSearchParams({ steps: JSON.stringify([{ path: "/pricing" }, { path: "/signup" }]) }).toString()}`],
  ])("forwards an All Time range to %s as sent, so the pipe alone decides where it starts", async (name, extra) => {
    const { deps, calls } = createFakeDeps();
    expect((await proxyEndpoint(request(name, `date_from=1970-01-01&date_to=2026-11-18${extra}`), deps)).status).toBe(200);
    expect(calls.map(({ url }) => new URL(url).pathname)).toEqual([`/v0/pipes/${name}.json`]);
    expect(new URL(calls[0]?.url ?? "").searchParams.get("date_from")).toBe("1970-01-01");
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

  describe("the speed score", () => {
    const SCORE_ENDPOINTS = [
      "web_vitals_score",
      "web_vitals_score_metrics",
      "web_vitals_score_breakdown",
      "web_vitals_score_series",
    ];

    it("serves its endpoints", async () => {
      const { deps } = createFakeDeps();
      for (const name of SCORE_ENDPOINTS) expect((await proxyEndpoint(request(name), deps)).status).toBe(200);
    });

    it("forwards the dimension of the breakdown and the grain of the series", async () => {
      const { deps, calls } = createFakeDeps();
      await proxyEndpoint(request("web_vitals_score_breakdown", "dimension=country&limit=5&sort_order=asc"), deps);
      await proxyEndpoint(request("web_vitals_score_series", "grain=hour"), deps);
      expect(calls.map((call) => call.url)).toEqual([
        "http://tb.test/v0/pipes/web_vitals_score_breakdown.json?tenant_id=acme&sort_order=asc&limit=5&dimension=country",
        "http://tb.test/v0/pipes/web_vitals_score_series.json?tenant_id=acme&grain=hour",
      ]);
    });

    it("forwards the fewest measurements a metric needs and rejects anything but a whole number", async () => {
      const { deps, calls } = createFakeDeps();
      await proxyEndpoint(request("web_vitals_score_breakdown", "min_measurements=5"), deps);
      expect(calls[0]?.url).toBe("http://tb.test/v0/pipes/web_vitals_score_breakdown.json?tenant_id=acme&min_measurements=5");
      for (const bad of ["-1", "1.5", "many", "12345"])
        expect(
          (await proxyEndpoint(request("web_vitals_score_series", new URLSearchParams({ min_measurements: bad }).toString()), deps)).status,
        ).toBe(400);
      expect(calls).toHaveLength(1);
    });

    it("rejects a malformed dimension or grain, never calling Tinybird", async () => {
      const { deps, calls } = createFakeDeps();
      for (const query of ["dimension=a;b", "dimension=", "dimension=waytoolongadimensionname", "grain=week", "grain="])
        expect((await proxyEndpoint(request("web_vitals_score_breakdown", query), deps)).status).toBe(400);
      expect(calls).toHaveLength(0);
    });

    it("passes on the pipe's refusal of a dimension it does not know", async () => {
      expect(
        await proxyEndpoint(
          request("web_vitals_score_breakdown", "dimension=planet"),
          createFakeDeps({
            fetch: async () =>
              new Response(
                JSON.stringify({ error: "dimension must be one of route, page, device, browser, country" }),
                { status: 400 },
              ),
          }).deps,
        ),
      ).toEqual({ status: 400, body: { error: "dimension must be one of route, page, device, browser, country" } });
    });
  });

  describe("conversion paths", () => {
    it("allows them and forwards the goal, the depth, the paging and the comparison", async () => {
      const { deps, calls } = createFakeDeps();
      const result = await proxyEndpoint(
        request("conversion_paths", "goal_event=signup&depth=4&limit=20&skip=20&include_previous_period=true&compare=previous_period&location=ES"),
        deps,
      );
      expect(result.status).toBe(200);
      expect(calls[0]?.url).toBe(
        "http://tb.test/v0/pipes/conversion_paths.json?tenant_id=acme&limit=20&skip=20&include_previous_period=true&location=ES&goal_event=signup&compare=previous_period&depth=4",
      );
    });

    it.each(["0", "6", "-1", "1.5", "05", "", "three"])("refuses a depth of %j and never calls Tinybird", async (depth) => {
      const { deps, calls } = createFakeDeps();
      expect(await proxyEndpoint(request("conversion_paths", new URLSearchParams({ goal_path: "/thanks", depth }).toString()), deps)).toEqual({
        status: 400,
        body: { error: "Invalid depth" },
      });
      expect(calls).toHaveLength(0);
    });

    it.each(["1", "5"])("takes a depth of %s", async (depth) => {
      const { deps } = createFakeDeps();
      expect((await proxyEndpoint(request("conversion_paths", `goal_path=%2Fthanks&depth=${depth}`), deps)).status).toBe(200);
    });

    const refusedWith = (error: string): ProxyDeps => ({
      tinybird: { host: "http://tb.test", token: "secret-token" },
      filtersOf: upToDateWorkspace,
      fetch: async () => new Response(JSON.stringify({ error }), { status: 400 }),
    });

    it.each([
      ["Conversion paths cover at most 366 days", "[Error] Conversion paths cover at most 366 days: while executing 'FUNCTION throwIf(...)'. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO)"],
      ["depth must be 1 to 5", "depth must be 1 to 5"],
      ["Give exactly one of goal_path, goal_event or goal_event_match", "Give exactly one of goal_path, goal_event or goal_event_match"],
    ])("passes on the pipe's own refusal as a 400 with only its message: %s", async (message, upstream) => {
      expect(await proxyEndpoint(request("conversion_paths", "goal_path=%2Fthanks"), refusedWith(upstream))).toEqual({ status: 400, body: { error: message } });
    });

    it("keeps a conversion path refusal from another pipe as a plain upstream error", async () => {
      expect(await proxyEndpoint(request("top_pages"), refusedWith("Conversion paths cover at most 366 days"))).toEqual({
        status: 502,
        body: { error: "Upstream error" },
      });
    });
  });

  describe("conversion flows", () => {
    it("allows them and forwards the goal, the depth and the pages per step, pinned to the tenant", async () => {
      const { deps, calls } = createFakeDeps({ tenantId: "my-tenant" });
      const result = await proxyEndpoint(
        request("conversion_flows", "tenant_id=someone-else&goal_path=%2Fthanks&depth=4&pages_per_step=8&location=ES"),
        deps,
      );
      expect(result.status).toBe(200);
      expect(calls[0]?.url).toBe(
        "http://tb.test/v0/pipes/conversion_flows.json?tenant_id=my-tenant&location=ES&goal_path=%2Fthanks&depth=4&pages_per_step=8",
      );
    });

    it.each(["", "-1", "1.5", "six", "100", "6; DROP"])("refuses %j pages per step and never calls Tinybird", async (pages) => {
      const { deps, calls } = createFakeDeps();
      expect(
        await proxyEndpoint(request("conversion_flows", new URLSearchParams({ goal_path: "/thanks", pages_per_step: pages }).toString()), deps),
      ).toEqual({ status: 400, body: { error: "Invalid pages_per_step" } });
      expect(calls).toHaveLength(0);
    });

    const refusedWith = (error: string): ProxyDeps => ({
      tinybird: { host: "http://tb.test", token: "secret-token" },
      filtersOf: upToDateWorkspace,
      fetch: async () => new Response(JSON.stringify({ error }), { status: 400 }),
    });

    it.each([
      ["Conversion paths cover at most 366 days", "[Error] Conversion paths cover at most 366 days: while executing 'FUNCTION throwIf(...)'. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO)"],
      ["depth must be 1 to 5", "depth must be 1 to 5"],
      ["Give exactly one of goal_path, goal_event or goal_event_match", "Give exactly one of goal_path, goal_event or goal_event_match"],
      ["pages_per_step must be 1 to 10", "pages_per_step must be 1 to 10"],
    ])("passes on the pipe's own refusal as a 400 with only its message: %s", async (message, upstream) => {
      expect(await proxyEndpoint(request("conversion_flows", "goal_path=%2Fthanks&pages_per_step=11"), refusedWith(upstream))).toEqual({
        status: 400,
        body: { error: message },
      });
    });
  });

  it("ignores a caller tenant_id for conversions when pinned", async () => {
    const { deps, calls } = createFakeDeps({ tenantId: "my-tenant" });
    await proxyEndpoint(request("conversions", "tenant_id=someone-else&goal_path=/thanks"), deps);
    expect(calls[0]?.url).toBe(
      "http://tb.test/v0/pipes/conversions.json?tenant_id=my-tenant&goal_path=%2Fthanks",
    );
  });
});
