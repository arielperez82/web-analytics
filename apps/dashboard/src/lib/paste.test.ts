import { describe, expect, it } from "vitest";

import { readPaste } from "./paste";

const typed = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  name: "Northwind",
  host: "https://api.us-east.aws.tinybird.co",
  token: "p.read-token",
  ...overrides,
});

const hostOf = (host: unknown, allowLocal = false) => {
  const paste = readPaste(typed({ host }), { allowLocal });
  return "error" in paste ? paste.error : paste.host;
};

const HOST_ERROR = "Give the workspace’s API address, such as https://api.us-east.aws.tinybird.co";

describe("readPaste", () => {
  it("takes a name, a Tinybird host and a token, without the space a paste brings along", () => {
    expect(
      readPaste(typed({ name: " Northwind ", host: " https://api.tinybird.co/ ", token: " p.read-token\n" }), { allowLocal: false }),
    ).toEqual({ name: "Northwind", host: "https://api.tinybird.co", token: "p.read-token" });
  });

  it.each(["https://api.tinybird.co", "https://api.us-east.aws.tinybird.co", "https://api.europe-west2.gcp.tinybird.co"])(
    "accepts the API host of a region: %s",
    (host) => {
      expect(hostOf(host)).toBe(host);
    },
  );

  it.each([
    "http://api.tinybird.co",
    "https://api.tinybird.co.evil.com",
    "https://eviltinybird.co",
    "https://api.eviltinybird.co",
    "https://tinybird.co",
    "https://cloud.tinybird.co",
    "https://evil.com/api.tinybird.co",
    "https://evil.com#api.tinybird.co",
    "https://api.tinybird.co@evil.com",
    "https://user:pass@api.tinybird.co",
    "https://api.tinybird.co:8443",
    "https://api.tinybird.co/v0/pipes",
    "https://api.tinybird.co/?x=1",
    "https://api.tinybird.co.",
    "https://169.254.169.254",
    "https://localhost",
    "http://localhost:7181",
    "api.tinybird.co",
    "",
    undefined,
    ["https://api.tinybird.co"],
  ])("refuses any other address, since the server sends the token there: %j", (host) => {
    expect(hostOf(host)).toBe(HOST_ERROR);
  });

  it("accepts Tinybird Local only where that is allowed, and no other plain address there", () => {
    expect(hostOf("http://localhost:7181", true)).toBe("http://localhost:7181");
    expect(hostOf("http://127.0.0.1:7181/", true)).toBe("http://127.0.0.1:7181");
    expect(hostOf("http://api.tinybird.co", true)).toBe(HOST_ERROR);
    expect(hostOf("http://localhost:7181/v0", true)).toBe(HOST_ERROR);
  });

  it.each([
    [{ name: " " }, "Give the project a name of 1 to 60 characters"],
    [{ name: "x".repeat(61) }, "Give the project a name of 1 to 60 characters"],
    [{ token: "" }, "Paste the workspace’s read token"],
    [{ token: undefined }, "Paste the workspace’s read token"],
    [{ token: "two words" }, "That is not a Tinybird token"],
    [{ token: "line\r\nX-Header: 1" }, "That is not a Tinybird token"],
    [{ token: "x".repeat(1001) }, "That is not a Tinybird token"],
  ])("says what is wrong, and never repeats the token: %j", (overrides, error) => {
    expect(readPaste(typed(overrides), { allowLocal: false })).toEqual({ error });
  });

  it.each([null, "text", []])("refuses a body that is not an object: %j", (body) => {
    expect(readPaste(body, { allowLocal: false })).toHaveProperty("error");
  });
});
