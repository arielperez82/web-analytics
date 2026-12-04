import { describe, expect, it } from "vitest";

import { eventMatchParam } from "./event-match";
import { denominatorOf, describeGoal, isValidGoalEvent, isValidGoalPath, parseGoals } from "./goals";

describe("isValidGoalPath", () => {
  it("counts characters, so a path of 200 emoji-wide characters fits and 201 do not", () => {
    expect(isValidGoalPath(`/${"😀".repeat(199)}`)).toBe(true);
    expect(isValidGoalPath(`/${"😀".repeat(200)}`)).toBe(false);
  });

  it.each(["/", "/book/confirmed", "/it's/done", "/café/done", "/a b"])(
    "accepts %s",
    (path) => expect(isValidGoalPath(path)).toBe(true),
  );

  it.each([
    ["no leading slash", "book/confirmed"],
    ["empty", ""],
    ["a percent sign", "/caf%C3%A9/done"],
    ["a query string", "/book?step=2"],
    ["a fragment", "/book#done"],
    ["a full url", "https://example.com/book"],
    ["too long", `/${"a".repeat(200)}`],
  ])("rejects a path with %s", (_label, path) =>
    expect(isValidGoalPath(path)).toBe(false),
  );
});

describe("parseGoals", () => {
  it("returns no goals and no errors when nothing is configured", () => {
    expect(parseGoals(undefined)).toEqual({ goals: [], errors: [] });
    expect(parseGoals("  ")).toEqual({ goals: [], errors: [] });
  });

  it("reads goals from a JSON array", () => {
    const raw = JSON.stringify([
      { name: "Book a session", path: "/book/confirmed" },
      { name: "Signed up", path: "/welcome/done" },
    ]);
    expect(parseGoals(raw)).toEqual({
      goals: [
        { name: "Book a session", path: "/book/confirmed" },
        { name: "Signed up", path: "/welcome/done" },
      ],
      errors: [],
    });
  });

  it("drops an invalid entry, keeps the valid ones and says what was wrong", () => {
    const raw = JSON.stringify([
      { name: "Good", path: "/ok" },
      { name: "Bad path", path: "no-slash" },
      { name: "", path: "/nameless" },
      { path: "/missing-name" },
      "not an object",
    ]);
    const result = parseGoals(raw);
    expect(result.goals).toEqual([{ name: "Good", path: "/ok" }]);
    expect(result.errors).toHaveLength(4);
    expect(result.errors[0]).toContain("Bad path");
  });

  it("reports malformed JSON instead of throwing", () => {
    const result = parseGoals("{not json");
    expect(result.goals).toEqual([]);
    expect(result.errors).toEqual(["DASHBOARD_GOALS is not valid JSON"]);
  });

  it("reports a value that is not an array", () => {
    const result = parseGoals(JSON.stringify({ name: "x", path: "/x" }));
    expect(result.goals).toEqual([]);
    expect(result.errors).toEqual(["DASHBOARD_GOALS must be a JSON array"]);
  });

  it("limits how many goals are shown", () => {
    const raw = JSON.stringify(
      Array.from({ length: 12 }, (_, i) => ({ name: `g${i}`, path: `/g${i}` })),
    );
    const result = parseGoals(raw);
    expect(result.goals).toHaveLength(10);
    expect(result.errors).toEqual(["DASHBOARD_GOALS allows at most 10 goals; the rest were ignored"]);
  });
});

describe("isValidGoalEvent", () => {
  it.each(["signup_completed", "checkout.done", "cta:clicked", "a-b"])("accepts %s", (event) =>
    expect(isValidGoalEvent(event)).toBe(true),
  );

  it.each([
    ["empty", ""],
    ["a space", "sign up"],
    ["a slash", "/thanks"],
    ["a quote", "it's"],
    ["too long", "a".repeat(101)],
  ])("rejects an event with %s", (_label, event) => expect(isValidGoalEvent(event)).toBe(false));
});

describe("parseGoals with event goals", () => {
  it("reads a goal that names an event instead of a path", () => {
    const raw = JSON.stringify([{ name: "Signed up", event: "signup_completed" }]);
    expect(parseGoals(raw)).toEqual({
      goals: [{ name: "Signed up", event: "signup_completed" }],
      errors: [],
    });
  });

  it("rejects a goal that names both a path and an event, or neither", () => {
    const raw = JSON.stringify([
      { name: "Both", path: "/a", event: "b" },
      { name: "Neither" },
      { name: "Bad event", event: "no spaces allowed" },
    ]);
    const result = parseGoals(raw);
    expect(result.goals).toEqual([]);
    expect(result.errors).toHaveLength(3);
    expect(result.errors[0]).toContain("Both");
  });
});

describe("parseGoals with a retired eventPattern", () => {
  it("refuses an eventPattern goal and keeps the rest", () => {
    const raw = JSON.stringify([
      { name: "Good", event: "ok" },
      { name: "Old", eventPattern: "signup_.*" },
    ]);
    const result = parseGoals(raw);
    expect(result.goals).toEqual([{ name: "Good", event: "ok" }]);
    expect(result.errors).toEqual(["Old has an eventPattern, which was removed; use events"]);
  });

  it("refuses an eventPattern next to another key instead of ignoring it", () => {
    const raw = JSON.stringify([
      { name: "WithPath", path: "/a", eventPattern: "b.*" },
      { name: "WithEvent", event: "a", eventPattern: "b.*" },
    ]);
    const result = parseGoals(raw);
    expect(result.goals).toEqual([]);
    expect(result.errors).toEqual([
      "WithPath has an eventPattern, which was removed; use events",
      "WithEvent has an eventPattern, which was removed; use events",
    ]);
  });

  it("names every kind of goal when several are given", () => {
    const raw = JSON.stringify([{ name: "Several", path: "/a", event: "b", events: [{ equals: "c" }] }]);
    expect(parseGoals(raw).errors).toEqual(["Several needs one of a path, an event or events, not several"]);
  });
});

describe("parseGoals with event matcher goals", () => {
  it("reads a goal whose event name must satisfy every condition", () => {
    const raw = JSON.stringify([
      { name: "Signups", events: [{ startsWith: ["signup_", "register_"], ignoreCase: true }, { contains: "test", not: true }], denominator: "visitor" },
    ]);
    expect(parseGoals(raw)).toEqual({
      goals: [
        {
          name: "Signups",
          events: [
            { operator: "startsWith", values: ["signup_", "register_"], not: false, ignoreCase: true },
            { operator: "contains", values: ["test"], not: true, ignoreCase: false },
          ],
          denominator: "visitor",
        },
      ],
      errors: [],
    });
  });

  it("fails closed on bad conditions and names the goal and the reason", () => {
    const raw = JSON.stringify([
      { name: "Good", event: "ok" },
      { name: "Regex", events: [{ regex: "a.*" }] },
      { name: "Empty", events: [] },
      { name: "Quote", events: [{ equals: "a'b" }] },
    ]);
    const result = parseGoals(raw);
    expect(result.goals).toEqual([{ name: "Good", event: "ok" }]);
    expect(result.errors).toEqual([
      "Regex has invalid events: unknown condition key regex",
      "Empty has invalid events: give 1 to 5 conditions",
      expect.stringMatching(/^Quote has invalid events: values may use letters/),
    ]);
  });

  it("allows only one of path, event and events", () => {
    const raw = JSON.stringify([{ name: "A", event: "a", events: [{ equals: "a" }] }]);
    expect(parseGoals(raw).goals).toEqual([]);
    expect(parseGoals(raw).errors).toHaveLength(1);
  });
});

describe("parseGoals with events too long to send", () => {

  it("refuses a goal whose conditions exceed the 1000 characters the API takes, and says so", () => {
    const values = Array.from({ length: 10 }, (_, index) => `value_number_${index}`);
    const events = Array.from({ length: 5 }, () => ({ startsWith: values }));
    const result = parseGoals(JSON.stringify([{ name: "Big", events }]));
    expect(result.goals).toEqual([]);
    expect(result.errors).toEqual(["Big has events that are too long: at most 1000 characters once sent"]);
  });

  it("accepts a goal that is within the limits of values and conditions and short enough to send", () => {
    const events = Array.from({ length: 5 }, () => ({ equals: Array.from({ length: 10 }, () => "v") }));
    expect(parseGoals(JSON.stringify([{ name: "Wide", events }])).errors).toEqual([]);
  });
});

describe("goal presentation", () => {
  const path = { name: "Booked", path: "/book" };
  const event = { name: "Signed up", event: "signup_completed" };

  it("asks the API with the parameter that matches the goal kind", () => {
    expect(describeGoal(path).query).toEqual({ goal_path: "/book" });
    expect(describeGoal(event).query).toEqual({ goal_event: "signup_completed" });
  });

  it("labels a goal with what it matches", () => {
    expect(describeGoal(path).label).toBe("/book");
    expect(describeGoal(event).label).toBe("signup_completed");
  });

  it("asks the API for matcher goals with one JSON parameter and labels them in words", () => {
    const events = [{ operator: "startsWith", values: ["signup_"], not: false, ignoreCase: false }] as const;
    const goal = { name: "Signups", events, denominator: "visitor" } as const;
    expect(describeGoal(goal).query).toEqual({ goal_event_match: eventMatchParam(events), goal_denominator: "visitor" });
    expect(describeGoal(goal).label).toBe("starts with signup_");
  });

  it("keys matcher goals apart from the other kinds and from each other", () => {
    const first = describeGoal({ name: "x", events: [{ operator: "equals", values: ["a"], not: false, ignoreCase: false }] }).key;
    const second = describeGoal({ name: "x", events: [{ operator: "equals", values: ["a"], not: true, ignoreCase: false }] }).key;
    expect(new Set([first, second, describeGoal({ name: "x", event: "a" }).key]).size).toBe(3);
  });

  it("keys the kinds apart even when the text is the same", () => {
    const keys = [describeGoal(path).key, describeGoal({ name: "x", event: "/book" }).key];
    expect(new Set(keys).size).toBe(2);
  });
});

describe("goal denominators", () => {
  it("reads a denominator on a path, event or events goal", () => {
    const raw = JSON.stringify([
      { name: "A", path: "/a", denominator: "visitor" },
      { name: "B", event: "b", denominator: "page_view" },
      { name: "C", events: [{ startsWith: "c_" }], denominator: "none" },
      { name: "D", path: "/d", denominator: "session" },
    ]);
    expect(parseGoals(raw)).toEqual({
      goals: [
        { name: "A", path: "/a", denominator: "visitor" },
        { name: "B", event: "b", denominator: "page_view" },
        { name: "C", events: [{ operator: "startsWith", values: ["c_"], not: false, ignoreCase: false }], denominator: "none" },
        { name: "D", path: "/d", denominator: "session" },
      ],
      errors: [],
    });
  });

  it("fails closed on a denominator it does not know and names the choices", () => {
    const raw = JSON.stringify([
      { name: "Typo", path: "/a", denominator: "sessions" },
      { name: "Number", path: "/b", denominator: 3 },
    ]);
    const result = parseGoals(raw);
    expect(result.goals).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toMatch(/Typo.*session, visitor, page_view or none/);
  });

  it("falls back to the session denominator when the goal names none", () => {
    expect(denominatorOf({ name: "A", path: "/a" })).toBe("session");
    expect(denominatorOf({ name: "A", path: "/a", denominator: "none" })).toBe("none");
  });

  it("asks the API for a denominator only when the goal chose one", () => {
    expect(describeGoal({ name: "A", path: "/a" }).query).toEqual({ goal_path: "/a" });
    expect(describeGoal({ name: "A", event: "e", denominator: "visitor" }).query).toEqual({
      goal_event: "e",
      goal_denominator: "visitor",
    });
  });
});
