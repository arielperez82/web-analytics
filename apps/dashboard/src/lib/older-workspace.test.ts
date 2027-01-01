import { describe, expect, it } from "vitest";

import { proxyEndpoint } from "./endpoint-proxy";

const answering = (status: number, body: unknown) => ({
  tinybird: { host: "http://tb.test", token: "secret-token" },
  tenantId: "acme",
  fetch: async () => new Response(JSON.stringify(body), { status }),
});

const ask = (name: string, deps: ReturnType<typeof answering>) =>
  proxyEndpoint({ name, query: new URLSearchParams(), authenticated: true }, deps);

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
