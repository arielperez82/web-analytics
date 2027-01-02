import { describe, expect, it } from "vitest";

import { parseClientIpHeader } from "./client-ip";

describe("parseClientIpHeader", () => {
  it.each([undefined, "", "  "])(
    "reads x-forwarded-for when the host names no header (%j)",
    (raw) => {
      expect(parseClientIpHeader(raw)).toBe("x-forwarded-for");
    },
  );

  it.each([
    ["x-forwarded-for", "x-forwarded-for"],
    ["cf-connecting-ip", "cf-connecting-ip"],
    [" CF-Connecting-IP ", "cf-connecting-ip"],
  ])("takes the header the host names (%j)", (raw, expected) => {
    expect(parseClientIpHeader(raw)).toBe(expected);
  });

  it.each(["cf-conecting-ip", "true-client-ip", "cf-connecting-ip,x-forwarded-for"])(
    "has no answer for %j, rather than falling back to a header the host did not name",
    (raw) => {
      expect(parseClientIpHeader(raw)).toBeUndefined();
    },
  );
});
