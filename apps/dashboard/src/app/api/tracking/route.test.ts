import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

const configure = (env: Readonly<Record<string, string>>): void => {
  Object.entries({
    TINYBIRD_HOST: "https://tinybird.test",
    TRACKING_TINYBIRD_TOKEN: "tracker-token",
    IDENTITY_SALT_SECRET: "salt-secret",
    TRACKING_ALLOWED_ORIGINS: "https://example.com=acme",
    UPSTASH_REDIS_REST_URL: "https://upstash.test",
    UPSTASH_REDIS_REST_TOKEN: "upstash-token",
    ...env,
  }).forEach(([name, value]) => vi.stubEnv(name, value));
};

const visitorIdFor = async (
  headers: Readonly<Record<string, string>>,
): Promise<unknown> => {
  const fetchStub = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ result: null }),
  );
  vi.stubGlobal("fetch", fetchStub);
  const response = await POST(
    new Request("https://dashboard.test/api/tracking", {
      method: "POST",
      headers: { origin: "https://example.com", ...headers },
      body: JSON.stringify({ payload: { id_mode: "anonymous" } }),
    }),
  );
  expect(response.status).toBe(202);
  const stored = fetchStub.mock.calls.find(([url]) =>
    url.startsWith("https://tinybird.test"),
  );
  return JSON.parse(String(stored?.[1]?.body)).payload.visitor_id;
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/tracking", () => {
  it("takes the address from cf-connecting-ip when TRACKING_CLIENT_IP_HEADER names it", async () => {
    configure({ TRACKING_CLIENT_IP_HEADER: "cf-connecting-ip" });
    const visitor = { "cf-connecting-ip": "203.0.113.7" };

    expect(
      await visitorIdFor({ ...visitor, "x-forwarded-for": "198.51.100.9" }),
    ).toBe(await visitorIdFor({ ...visitor, "x-forwarded-for": "192.0.2.44" }));
  });

  it("takes no notice of cf-connecting-ip when the setting is left out", async () => {
    configure({});
    const visitor = { "x-forwarded-for": "203.0.113.7" };

    expect(
      await visitorIdFor({ ...visitor, "cf-connecting-ip": "198.51.100.9" }),
    ).toBe(
      await visitorIdFor({ ...visitor, "cf-connecting-ip": "192.0.2.44" }),
    );
  });
});
