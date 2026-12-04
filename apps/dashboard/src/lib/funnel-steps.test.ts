import { describe, expect, it } from "vitest";

import { describeFunnelStep, funnelStepsParam, MAX_FUNNEL_STEPS, MAX_STEPS_PARAM_LENGTH, MIN_FUNNEL_STEPS, parseFunnelSteps } from "./funnel-steps";

const wire = (steps: unknown): string => JSON.stringify(steps);

const paidCondition = { op: "starts_with", values: ["checkout_"], not: false, ignore_case: true };

describe("parseFunnelSteps", () => {
  it("reads page, event and event-pattern steps in order", () => {
    expect(parseFunnelSteps(wire([{ path: "/pricing" }, { event: "signup_completed" }, { events: [paidCondition] }]))).toEqual([
      { path: "/pricing" },
      { event: "signup_completed" },
      { events: [{ operator: "startsWith", values: ["checkout_"], not: false, ignoreCase: true }] },
    ]);
  });

  it.each([
    ["text that is not JSON", "not json"],
    ["a list of one step", wire([{ path: "/a" }])],
    ["a list longer than the most steps", wire(Array.from({ length: MAX_FUNNEL_STEPS + 1 }, (_, index) => ({ path: `/p${index}` })))],
    ["an object instead of a list", wire({ path: "/a" })],
    ["a step with two kinds", wire([{ path: "/a", event: "x" }, { path: "/b" }])],
    ["a step of an unknown kind", wire([{ page: "/a" }, { path: "/b" }])],
    ["a path that does not start with a slash", wire([{ path: "a" }, { path: "/b" }])],
    ["a path with a query", wire([{ path: "/a?x=1" }, { path: "/b" }])],
    ["an event name with spaces", wire([{ path: "/a" }, { event: "signed up" }])],
    ["an event pattern with an unknown operator", wire([{ path: "/a" }, { events: [{ ...paidCondition, op: "regex" }] }])],
    ["a page that repeats the one before", wire([{ path: "/a" }, { path: "/a" }])],
    ["a page that repeats the one before but for a trailing slash", wire([{ path: "/a/" }, { path: "/a" }])],
    ["an event that repeats the one before", wire([{ event: "x" }, { event: "x" }])],
    ["text longer than the limit", wire([{ path: `/${"a".repeat(MAX_STEPS_PARAM_LENGTH)}` }, { path: "/b" }])],
    [
      "event conditions that repeat the step before in another order",
      wire([
        { events: [paidCondition, { ...paidCondition, op: "ends_with", values: ["_test"] }] },
        { events: [{ ...paidCondition, op: "ends_with", values: ["_test"] }, paidCondition] },
      ]),
    ],
    [
      "event values that repeat the step before in another order",
      wire([{ events: [{ ...paidCondition, values: ["a_", "b_"] }] }, { events: [{ ...paidCondition, values: ["b_", "a_"] }] }]),
    ],
  ])("refuses %s", (_label, raw) => {
    expect(typeof parseFunnelSteps(raw)).toBe("string");
  });

  it.each([
    ["op", { op: "ends_with" }],
    ["values", { values: ["refund_"] }],
    ["not", { not: true }],
    ["ignore_case", { ignore_case: false }],
  ])("takes adjacent event-pattern steps that differ only in %s", (_field, change) => {
    expect(parseFunnelSteps(wire([{ events: [paidCondition] }, { events: [{ ...paidCondition, ...change }] }]))).toHaveLength(2);
  });

  it("takes valid steps up to exactly the length limit and refuses one character more", () => {
    const steps = wire([{ path: "/a" }, { path: "/b" }]);
    const padded = (length: number) => steps.padEnd(length, " ");
    expect(parseFunnelSteps(padded(MAX_STEPS_PARAM_LENGTH))).toEqual([{ path: "/a" }, { path: "/b" }]);
    expect(parseFunnelSteps(padded(MAX_STEPS_PARAM_LENGTH + 1))).toBe(`steps are limited to ${MAX_STEPS_PARAM_LENGTH} characters`);
  });

  it("counts characters, so an emoji counts once, as the API counts it", () => {
    const emoji = `/${"😀".repeat(199)}`;
    const steps = wire([{ path: emoji }, { path: "/b" }]);
    const padded = (length: number) => `${steps}${" ".repeat(length - [...steps].length)}`;
    expect(parseFunnelSteps(padded(MAX_STEPS_PARAM_LENGTH))).toEqual([{ path: emoji }, { path: "/b" }]);
    expect(parseFunnelSteps(padded(MAX_STEPS_PARAM_LENGTH + 1))).toBe(`steps are limited to ${MAX_STEPS_PARAM_LENGTH} characters`);
  });

  it("allows a step to come back later in the funnel", () => {
    expect(parseFunnelSteps(wire([{ path: "/a" }, { path: "/b" }, { path: "/a" }]))).toEqual([{ path: "/a" }, { path: "/b" }, { path: "/a" }]);
  });

  it(`accepts from ${MIN_FUNNEL_STEPS} to ${MAX_FUNNEL_STEPS} steps`, () => {
    const steps = (count: number) => wire(Array.from({ length: count }, (_, index) => ({ path: `/p${index}` })));
    expect(parseFunnelSteps(steps(MIN_FUNNEL_STEPS))).toHaveLength(MIN_FUNNEL_STEPS);
    expect(parseFunnelSteps(steps(MAX_FUNNEL_STEPS))).toHaveLength(MAX_FUNNEL_STEPS);
  });
});

describe("funnelStepsParam", () => {
  it("writes steps back as the text they were read from", () => {
    const raw = wire([{ path: "/pricing" }, { event: "signup_completed" }, { events: [paidCondition] }]);
    const steps = parseFunnelSteps(raw);
    expect(typeof steps === "string" ? steps : funnelStepsParam(steps)).toBe(raw);
  });
});

describe("describeFunnelStep", () => {
  it.each([
    [{ path: "/pricing" }, "/pricing"],
    [{ event: "signup_completed" }, "signup_completed"],
    [{ events: [{ operator: "startsWith", values: ["checkout_"], not: false, ignoreCase: true }] }, "starts with checkout_ (any case)"],
  ] as const)("names %o as %s", (step, label) => {
    expect(describeFunnelStep(step)).toBe(label);
  });
});
