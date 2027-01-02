import { describe, expect, it } from "vitest";

import { createInMemorySessionStore } from "./proxy-identity";
import {
  handlePreflight,
  handleTracking,
  type TrackingDeps,
} from "./tracking-proxy";

type Forwarded = {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: Record<string, unknown>;
};

const createFakeDeps = (
  overrides: Partial<TrackingDeps> = {},
): { readonly deps: TrackingDeps; readonly forwarded: Forwarded[] } => {
  const forwarded: Forwarded[] = [];
  const deps: TrackingDeps = {
    tinybird: {
      host: "http://tb.test",
      token: "tracker-token",
      datasource: "analytics_events",
    },
    secret: "salt-secret",
    clientIpHeader: "x-forwarded-for",
    sites: [{ origin: "https://example.com", tenantId: "acme" }],
    store: createInMemorySessionStore(),
    now: () => Date.UTC(2026, 10, 10, 9, 0, 0),
    newSessionId: () => "session-1",
    fetch: async (url, init) => {
      forwarded.push({
        url: String(url),
        authorization: new Headers(init?.headers).get("authorization"),
        body: JSON.parse(String(init?.body)),
      });
      return new Response("{}", { status: 202 });
    },
    ...overrides,
  };
  return { deps, forwarded };
};

const anonymousEvent = {
  timestamp: "2026-11-10T09:00:00.000Z",
  action: "page_hit",
  version: "1",
  payload: { id_mode: "anonymous", pathname: "/" },
};

const post = (
  body: unknown,
  headers: Record<string, string> = {},
): { readonly body: string; readonly headers: Headers } => ({
  body: typeof body === "string" ? body : JSON.stringify(body),
  headers: new Headers({
    "x-forwarded-for": "203.0.113.7, 10.0.0.1",
    "user-agent": "Mozilla/5.0 test",
    origin: "https://example.com",
    ...headers,
  }),
});

describe("handleTracking site identity", () => {
  it("stamps the tenant and domain of the matched site, ignoring client claims", async () => {
    const { deps, forwarded } = createFakeDeps();
    await handleTracking(
      post({ ...anonymousEvent, tenant_id: "evil", domain: "evil.com" }),
      deps,
    );
    expect(forwarded[0]?.body).toMatchObject({
      tenant_id: "acme",
      domain: "example.com",
    });
  });
});

describe("handleTracking with several sites", () => {
  it("stamps each event with the tenant of its own origin, never another site's", async () => {
    const { deps, forwarded } = createFakeDeps({
      sites: [
        { origin: "https://example.com", tenantId: "acme" },
        { origin: "https://other.example", tenantId: "beta" },
      ],
    });
    await handleTracking(
      post(anonymousEvent, { origin: "https://other.example" }),
      deps,
    );
    expect(forwarded[0]?.body).toMatchObject({
      tenant_id: "beta",
      domain: "other.example",
    });
  });
});

describe("handleTracking anonymous events", () => {
  it("mints ids server side and marks the event daily_proxy", async () => {
    const { deps, forwarded } = createFakeDeps();
    const result = await handleTracking(post(anonymousEvent), deps);
    const payload = forwarded[0]?.body.payload as Record<string, unknown>;
    expect(result.status).toBe(202);
    expect(forwarded[0]?.body.session_id).toBe("session-1");
    expect(payload.id_mode).toBe("daily_proxy");
    expect(payload.visitor_id).toMatch(/^[0-9a-f]{16}$/);
    expect(payload.pathname).toBe("/");
  });

  it("forwards to the tracker datasource with the server-side token", async () => {
    const { deps, forwarded } = createFakeDeps();
    await handleTracking(post(anonymousEvent), deps);
    expect(forwarded[0]?.url).toBe(
      "http://tb.test/v0/events?name=analytics_events",
    );
    expect(forwarded[0]?.authorization).toBe("Bearer tracker-token");
  });

  it("uses the time zone the browser reports for the visitor's day, and does not store it", async () => {
    const { deps, forwarded } = createFakeDeps();
    await handleTracking(
      post({
        ...anonymousEvent,
        payload: { ...anonymousEvent.payload, time_zone: "Pacific/Pago_Pago" },
      }),
      deps,
    );
    await handleTracking(post(anonymousEvent), deps);
    const reported = forwarded[0]?.body.payload as Record<string, unknown>;
    const missing = forwarded[1]?.body.payload as Record<string, unknown>;
    expect(reported).not.toHaveProperty("time_zone");
    expect(reported.visitor_id).not.toBe(missing.visitor_id);
  });

  it("never forwards the raw ip", async () => {
    const { deps, forwarded } = createFakeDeps();
    await handleTracking(post(anonymousEvent), deps);
    expect(JSON.stringify(forwarded[0]?.body)).not.toContain("203.0.113.7");
  });

  it("keeps one session across hits from the same visitor", async () => {
    const { deps, forwarded } = createFakeDeps({
      newSessionId: (() => {
        let n = 0;
        return () => `session-${(n += 1)}`;
      })(),
    });
    await handleTracking(post(anonymousEvent), deps);
    await handleTracking(post(anonymousEvent), deps);
    expect(forwarded.map((f) => f.body.session_id)).toEqual([
      "session-1",
      "session-1",
    ]);
  });
});

const visitorIdFor = async (
  clientIpHeader: TrackingDeps["clientIpHeader"],
  headers: Record<string, string>,
): Promise<unknown> => {
  const { deps, forwarded } = createFakeDeps({ clientIpHeader });
  await handleTracking(post(anonymousEvent, headers), deps);
  const payload = forwarded[0]?.body.payload as Record<string, unknown>;
  return payload.visitor_id;
};

describe("handleTracking on a host that vouches for x-forwarded-for", () => {
  it("gives a visitor the same id as before the header could be chosen", async () => {
    expect(await visitorIdFor("x-forwarded-for", {})).toBe("4eee24eaefa02bb8");
  });

  it("tells visitors apart by the first address", async () => {
    expect(
      await visitorIdFor("x-forwarded-for", {
        "x-forwarded-for": "198.51.100.9, 10.0.0.1",
      }),
    ).not.toBe(await visitorIdFor("x-forwarded-for", {}));
  });

  it("ignores a cf-connecting-ip, which anyone can send there", async () => {
    expect(
      await visitorIdFor("x-forwarded-for", {
        "cf-connecting-ip": "198.51.100.9",
      }),
    ).toBe(await visitorIdFor("x-forwarded-for", {}));
  });
});

describe("handleTracking on a host that vouches for cf-connecting-ip", () => {
  const visitor = { "cf-connecting-ip": "203.0.113.7" };

  it("cannot be made to split a visitor with a forged x-forwarded-for", async () => {
    expect(
      await visitorIdFor("cf-connecting-ip", {
        ...visitor,
        "x-forwarded-for": "198.51.100.9, 203.0.113.7",
      }),
    ).toBe(
      await visitorIdFor("cf-connecting-ip", {
        ...visitor,
        "x-forwarded-for": "192.0.2.44, 203.0.113.7",
      }),
    );
  });

  it("cannot be made to merge two visitors with a forged x-forwarded-for", async () => {
    const forged = { "x-forwarded-for": "198.51.100.9" };
    expect(
      await visitorIdFor("cf-connecting-ip", { ...visitor, ...forged }),
    ).not.toBe(
      await visitorIdFor("cf-connecting-ip", {
        "cf-connecting-ip": "203.0.113.8",
        ...forged,
      }),
    );
  });

  it.each([undefined, "", "  "])(
    "drops an event without the address (%j), and never reads x-forwarded-for instead",
    async (address) => {
      const { deps, forwarded } = createFakeDeps({
        clientIpHeader: "cf-connecting-ip",
      });
      const result = await handleTracking(
        post(
          anonymousEvent,
          address === undefined ? {} : { "cf-connecting-ip": address },
        ),
        deps,
      );
      expect(result.status).toBe(502);
      expect(forwarded).toHaveLength(0);
    },
  );

  it("still passes on an event that carries its own ids, which needs no address", async () => {
    const { deps, forwarded } = createFakeDeps({
      clientIpHeader: "cf-connecting-ip",
    });
    const result = await handleTracking(
      post({ ...anonymousEvent, payload: { id_mode: "persistent" } }),
      deps,
    );
    expect(result.status).toBe(202);
    expect(forwarded).toHaveLength(1);
  });
});

describe("handleTracking client-identified events", () => {
  it("passes persistent events through without minting ids", async () => {
    const { deps, forwarded } = createFakeDeps();
    const persistent = {
      ...anonymousEvent,
      session_id: "client-session",
      payload: { id_mode: "persistent", visitor_id: "client-visitor" },
    };
    await handleTracking(post(persistent), deps);
    expect(forwarded[0]?.body).toEqual({
      ...persistent,
      reception_timestamp: "2026-11-10T09:00:00.000Z",
      tenant_id: "acme",
      domain: "example.com",
    });
  });
});

describe("handleTracking fails closed", () => {
  it("rejects malformed json without calling Tinybird", async () => {
    const { deps, forwarded } = createFakeDeps();
    const result = await handleTracking(post("{not json"), deps);
    expect(result.status).toBe(400);
    expect(forwarded).toHaveLength(0);
  });

  it("rejects a body that is not an event object", async () => {
    const { deps, forwarded } = createFakeDeps();
    const result = await handleTracking(post([1, 2]), deps);
    expect(result.status).toBe(400);
    expect(forwarded).toHaveLength(0);
  });

  it("returns 500 and never forwards when the salt secret is missing", async () => {
    const { deps, forwarded } = createFakeDeps({ secret: "" });
    const result = await handleTracking(post(anonymousEvent), deps);
    expect(result.status).toBe(500);
    expect(forwarded).toHaveLength(0);
  });

  it("returns 500 and never forwards when the host names a header that is not known", async () => {
    const { deps, forwarded } = createFakeDeps({ clientIpHeader: undefined });
    const result = await handleTracking(post(anonymousEvent), deps);
    expect(result.status).toBe(500);
    expect(forwarded).toHaveLength(0);
  });

  it("returns 500 when the tracker token is missing", async () => {
    const { deps, forwarded } = createFakeDeps({
      tinybird: { host: "http://tb.test", token: "", datasource: "x" },
    });
    const result = await handleTracking(post(anonymousEvent), deps);
    expect(result.status).toBe(500);
    expect(forwarded).toHaveLength(0);
  });

  it("returns 502 when Tinybird rejects the event", async () => {
    const { deps } = createFakeDeps({
      fetch: async () => new Response("no", { status: 403 }),
    });
    const result = await handleTracking(post(anonymousEvent), deps);
    expect(result.status).toBe(502);
  });
});

describe("handleTracking origin allowlist", () => {
  it("rejects events from origins that are not allowed", async () => {
    const { deps, forwarded } = createFakeDeps();
    const result = await handleTracking(
      post(anonymousEvent, { origin: "https://evil.test" }),
      deps,
    );
    expect(result.status).toBe(403);
    expect(forwarded).toHaveLength(0);
  });

  it("rejects events with no origin", async () => {
    const { deps, forwarded } = createFakeDeps();
    const result = await handleTracking(
      post(anonymousEvent, { origin: "" }),
      deps,
    );
    expect(result.status).toBe(403);
    expect(forwarded).toHaveLength(0);
  });

  it("rejects everything when no origins are configured", async () => {
    const { deps } = createFakeDeps({ sites: [] });
    const result = await handleTracking(post(anonymousEvent), deps);
    expect(result.status).toBe(403);
  });

  it("echoes the allowed origin back for CORS", async () => {
    const { deps } = createFakeDeps();
    const result = await handleTracking(post(anonymousEvent), deps);
    expect(result.headers["access-control-allow-origin"]).toBe(
      "https://example.com",
    );
  });
});

describe("handlePreflight", () => {
  it.each([
    ["the identity secret", { secret: "" }],
    ["a known address header", { clientIpHeader: undefined }],
    [
      "the tinybird token",
      { tinybird: { host: "http://tb.test", token: "", datasource: "d" } },
    ],
    [
      "the tinybird host",
      { tinybird: { host: "", token: "t", datasource: "d" } },
    ],
  ])("answers 500, not 204, when %s is not configured", (_case, overrides) => {
    const { deps } = createFakeDeps(overrides);

    const result = handlePreflight(
      new Headers({ origin: "https://example.com" }),
      deps,
    );

    expect(result.status).toBe(500);
  });

  it("allows POST from an allowed origin", () => {
    const { deps } = createFakeDeps();
    const result = handlePreflight(
      new Headers({ origin: "https://example.com" }),
      deps,
    );
    expect(result.status).toBe(204);
    expect(result.headers["access-control-allow-origin"]).toBe(
      "https://example.com",
    );
    expect(result.headers["access-control-allow-methods"]).toBe("POST");
  });

  it("refuses an origin that is not allowed", () => {
    const { deps } = createFakeDeps();
    const result = handlePreflight(
      new Headers({ origin: "https://evil.test" }),
      deps,
    );
    expect(result.status).toBe(403);
    expect(result.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("handleTracking when the session store fails", () => {
  it("returns 502 and does not forward an unidentified event", async () => {
    const { deps, forwarded } = createFakeDeps({
      store: {
        get: async () => {
          throw new Error("redis down");
        },
        set: async () => undefined,
      },
    });
    const result = await handleTracking(post(anonymousEvent), deps);
    expect(result.status).toBe(502);
    expect(forwarded).toHaveLength(0);
  });
});

describe("handleTracking reception time", () => {
  const receivedAt = Date.UTC(2026, 10, 10, 9, 0, 0);

  it("stamps reception_timestamp from the proxy clock", async () => {
    const { deps, forwarded } = createFakeDeps({ now: () => receivedAt });
    await handleTracking(post(anonymousEvent), deps);
    expect(forwarded[0]?.body["reception_timestamp"]).toBe(
      "2026-11-10T09:00:00.000Z",
    );
  });

  it("ignores a reception_timestamp claimed by the client", async () => {
    const { deps, forwarded } = createFakeDeps({ now: () => receivedAt });
    await handleTracking(
      post({ ...anonymousEvent, reception_timestamp: "1999-01-01T00:00:00.000Z" }),
      deps,
    );
    expect(forwarded[0]?.body["reception_timestamp"]).toBe(
      "2026-11-10T09:00:00.000Z",
    );
  });

  it("leaves the client-generated timestamp untouched, even when the clocks disagree", async () => {
    const { deps, forwarded } = createFakeDeps({ now: () => receivedAt });
    await handleTracking(
      post({ ...anonymousEvent, timestamp: "2026-11-09T09:00:00.000Z" }),
      deps,
    );
    expect(forwarded[0]?.body["timestamp"]).toBe("2026-11-09T09:00:00.000Z");
    expect(forwarded[0]?.body["reception_timestamp"]).toBe(
      "2026-11-10T09:00:00.000Z",
    );
  });
});
