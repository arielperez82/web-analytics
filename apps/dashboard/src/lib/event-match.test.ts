import { describe, expect, it } from "vitest";

import {
  describeEventConditions,
  eventMatchParam,
  parseConditionList,
  parseEventMatchParam,
} from "./event-match";

const condition = (overrides: Record<string, unknown> = {}) => ({ startsWith: "signup_", ...overrides });

describe("parseConditionList", () => {
  it.each([
    ["equals", "equals", "signup_done"],
    ["startsWith", "startsWith", "signup_"],
    ["endsWith", "endsWith", "_done"],
    ["contains", "contains", "gn"],
    ["glob", "glob", "signup_*"],
  ])("reads a %s condition with one value", (_label, key, value) => {
    expect(parseConditionList([{ [key]: value }])).toEqual([
      { operator: key, values: [value], not: false, ignoreCase: false },
    ]);
  });

  it("reads any-of values, negation and case-insensitivity", () => {
    expect(parseConditionList([{ startsWith: ["signup_", "register_"], not: true, ignoreCase: true }])).toEqual([
      { operator: "startsWith", values: ["signup_", "register_"], not: true, ignoreCase: true },
    ]);
  });

  it("keeps several conditions in order, to be ANDed", () => {
    expect(parseConditionList([condition(), { contains: "test", not: true }])).toEqual([
      { operator: "startsWith", values: ["signup_"], not: false, ignoreCase: false },
      { operator: "contains", values: ["test"], not: true, ignoreCase: false },
    ]);
  });

  it.each([
    ["not a list", { startsWith: "a" }],
    ["an empty list", []],
    ["more than 5 conditions", Array.from({ length: 6 }, () => condition())],
    ["a condition that is not an object", ["signup_"]],
    ["no operator", [{ not: true }]],
    ["two operators", [{ startsWith: "a", endsWith: "b" }]],
    ["an unknown key", [{ startsWith: "a", regex: ".*" }]],
    ["an empty value", [{ equals: "" }]],
    ["an empty list of values", [{ equals: [] }]],
    ["more than 10 values", [{ equals: Array.from({ length: 11 }, (_, i) => `e${i}`) }]],
    ["a value longer than 100 characters", [{ equals: "a".repeat(101) }]],
    ["a value that is not text", [{ equals: 5 }]],
    ["a value with a space", [{ contains: "a b" }]],
    ["a value with a quote", [{ contains: "a'b" }]],
    ["a wildcard outside glob", [{ startsWith: "a*" }]],
    ["a glob bracket", [{ glob: "a[bc]" }]],
    ["a non boolean not", [{ equals: "a", not: "yes" }]],
    ["a non boolean ignoreCase", [{ equals: "a", ignoreCase: 1 }]],
  ])("refuses %s", (_label, raw) => {
    expect(typeof parseConditionList(raw)).toBe("string");
  });

  it("allows * and ? in a glob only", () => {
    expect(parseConditionList([{ glob: "a?_*" }])).toEqual([
      { operator: "glob", values: ["a?_*"], not: false, ignoreCase: false },
    ]);
  });
});

describe("eventMatchParam and parseEventMatchParam", () => {
  const conditions = [
    { operator: "startsWith", values: ["signup_", "register_"], not: false, ignoreCase: true },
    { operator: "endsWith", values: ["_test"], not: true, ignoreCase: false },
  ] as const;

  it("sends conditions to Tinybird as one JSON text with snake case operators", () => {
    expect(JSON.parse(eventMatchParam(conditions))).toEqual([
      { op: "starts_with", values: ["signup_", "register_"], not: false, ignore_case: true },
      { op: "ends_with", values: ["_test"], not: true, ignore_case: false },
    ]);
  });

  it("reads back what it sends", () => {
    expect(parseEventMatchParam(eventMatchParam(conditions))).toEqual(conditions);
  });

  it.each([
    ["not JSON", "{"],
    ["not a list", "{}"],
    ["an empty list", "[]"],
    ["an unknown operator", JSON.stringify([{ op: "regex", values: ["a"], not: false, ignore_case: false }])],
    ["a missing flag", JSON.stringify([{ op: "equals", values: ["a"], not: false }])],
    ["an unknown key", JSON.stringify([{ op: "equals", values: ["a"], not: false, ignore_case: false, x: 1 }])],
    ["a quote in a value", JSON.stringify([{ op: "equals", values: ["a'b"], not: false, ignore_case: false }])],
    ["more than 5 conditions", JSON.stringify(Array.from({ length: 6 }, () => ({ op: "equals", values: ["a"], not: false, ignore_case: false })))],

  ])("refuses a parameter that is %s", (_label, raw) => {
    expect(typeof parseEventMatchParam(raw)).toBe("string");
  });

  const wire = (values: readonly string[], count = 1) =>
    JSON.stringify(Array.from({ length: count }, () => ({ op: "equals", values, not: false, ignore_case: false })));

  it("refuses a well formed parameter over 1000 characters, and says that is why", () => {
    const raw = wire(Array.from({ length: 10 }, () => "a".repeat(15)), 5);
    expect(raw.length).toBeGreaterThan(1000);
    expect(parseEventMatchParam(raw)).toBe("the match is limited to 1000 characters");
  });

  it("accepts each limit exactly", () => {
    const nine = Array.from({ length: 9 }, () => "a".repeat(100));
    const filler = wire([...nine, "x"]).length - 1;
    const exactly1000 = wire([...nine, "x".repeat(1000 - filler)]);
    expect(exactly1000).toHaveLength(1000);
    expect([
      wire(["a"], 5),
      wire(Array.from({ length: 10 }, () => "a")),
      wire(["a".repeat(100)]),
      exactly1000,
    ].map((raw) => typeof parseEventMatchParam(raw))).toEqual(["object", "object", "object", "object"]);
  });
});

describe("describeEventConditions", () => {
  it("reads as a sentence a person can check against their goal", () => {
    expect(
      describeEventConditions([
        { operator: "startsWith", values: ["signup_", "register_"], not: false, ignoreCase: false },
        { operator: "contains", values: ["test"], not: true, ignoreCase: true },
      ]),
    ).toBe("starts with signup_ or register_, and not contains test (any case)");
  });

  it("uses plain words for equals and glob", () => {
    expect(
      describeEventConditions([
        { operator: "equals", values: ["a"], not: false, ignoreCase: false },
        { operator: "glob", values: ["b*"], not: false, ignoreCase: false },
      ]),
    ).toBe("is a, and matches b*");
  });
});
