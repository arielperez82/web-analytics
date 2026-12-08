import { describe, expect, it } from "vitest";

import { checkDraft, draftFromParam, type FunnelDraft } from "./funnel-draft";
import { MAX_STEPS_PARAM_LENGTH } from "./funnel-steps";

const wire = (steps: unknown): string => JSON.stringify(steps);

const paid = { op: "starts_with", values: ["checkout_", "pay_"], not: true, ignore_case: true };

const blank = { kind: "path", path: "", event: "" } as const;

const withSteps = (draft: FunnelDraft, edit: (step: FunnelDraft["steps"][number], index: number) => object): FunnelDraft => ({
  ...draft,
  steps: draft.steps.map((step, index) => ({ ...step, ...edit(step, index) })),
});

describe("draftFromParam", () => {
  it("starts with two blank page steps when there are no steps", () => {
    expect(draftFromParam(undefined).steps).toMatchObject([blank, blank]);
  });

  it("starts with two blank page steps when the steps cannot be read", () => {
    expect(draftFromParam(wire([{ path: "/" }])).steps).toMatchObject([blank, blank]);
  });

  it("gives every step and condition its own key", () => {
    const { steps } = draftFromParam(wire([{ path: "/" }, { events: [paid, { ...paid, op: "contains" }] }, { event: "x" }]));
    const keys = [...steps.map((step) => step.key), ...steps.flatMap((step) => step.conditions.map((condition) => condition.key))];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("checkDraft", () => {
  it.each([
    ["a page, an event and an event pattern", [{ path: "/pricing" }, { event: "signup" }, { events: [paid] }]],
    ["several conditions", [{ events: [paid, { op: "ends_with", values: ["_test"], not: false, ignore_case: false }] }, { path: "/" }]],
  ])("writes back %s exactly as they were read", (_label, steps) => {
    expect(checkDraft(draftFromParam(wire(steps)))).toEqual({ steps: wire(steps) });
  });

  it("shows event values separated by commas and reads them back without spaces or empty values", () => {
    const draft = draftFromParam(wire([{ path: "/" }, { events: [paid] }]));
    expect(draft.steps[1]?.conditions[0]?.values).toBe("checkout_, pay_");

    const edited = withSteps(draft, (step) => ({
      conditions: step.conditions.map((condition) => ({ ...condition, values: " checkout_ ,, refund_ , " })),
    }));

    expect(checkDraft(edited)).toEqual({ steps: wire([{ path: "/" }, { events: [{ ...paid, values: ["checkout_", "refund_"] }] }]) });
  });

  it("trims spaces around a page path and an event name", () => {
    const draft = withSteps(draftFromParam(undefined), (_step, index) =>
      index === 0 ? { path: "  /pricing " } : { kind: "event", event: " signup  " },
    );
    expect(checkDraft(draft)).toEqual({ steps: wire([{ path: "/pricing" }, { event: "signup" }]) });
  });

  it("keeps what was typed for another kind out of the steps", () => {
    const draft = withSteps(draftFromParam(wire([{ path: "/a" }, { event: "signup" }])), (_step, index) =>
      index === 0 ? { kind: "event", event: "start" } : { kind: "path", path: "/b" },
    );
    expect(checkDraft(draft)).toEqual({ steps: wire([{ event: "start" }, { path: "/b" }]) });
  });

  it.each([
    ["a blank page path", draftFromParam(undefined), "Step 1 needs a path starting with / and without % ? or #"],
    [
      "a step repeating the one before",
      withSteps(draftFromParam(undefined), (_step, index) => ({ path: index === 0 ? "/a" : "/a/" })),
      "a step may not repeat the step right before it",
    ],
    [
      "steps longer than the limit",
      withSteps(draftFromParam(undefined), (_step, index) => ({ path: `/${String(index)}${"a".repeat(MAX_STEPS_PARAM_LENGTH / 2)}` })),
      `steps are limited to ${MAX_STEPS_PARAM_LENGTH} characters`,
    ],
  ])("refuses %s with the reason the report gives", (_label, draft, reason) => {
    expect(checkDraft(draft)).toEqual({ error: reason });
  });

  it("refuses an event condition with no values", () => {
    const draft = withSteps(draftFromParam(wire([{ events: [paid] }, { path: "/" }])), (step) => ({
      conditions: step.conditions.map((condition) => ({ ...condition, values: " , " })),
    }));
    expect(checkDraft(draft)).toEqual({ error: "Step 1 has invalid events: a condition takes 1 to 10 values" });
  });
});
