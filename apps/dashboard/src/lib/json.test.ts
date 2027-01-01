import { describe, expect, it } from "vitest";

import { jsonBodyOf } from "./json";

const sent = (body: string, type: string) => new Request("http://dash.test", { method: "POST", body, headers: { "Content-Type": type } });

describe("jsonBodyOf", () => {
  it.each(["application/json", "application/json; charset=utf-8", "Application/JSON"])("reads a body sent as %s", async (type) => {
    expect(await jsonBodyOf(sent('{"name":"x"}', type))).toEqual({ name: "x" });
  });

  it.each(["text/plain", "application/x-www-form-urlencoded", "text/plain; application/json"])(
    "does not read one sent as %s, which a form on another site could send",
    async (type) => {
      expect(await jsonBodyOf(sent('{"name":"x"}', type))).toBeUndefined();
    },
  );

  it("does not read a body that is not JSON", async () => {
    expect(await jsonBodyOf(sent("nonsense", "application/json"))).toBeUndefined();
  });
});
