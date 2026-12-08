import { describe, expect, it } from "vitest";

import { MAX_CONDITIONS } from "./event-match";
import {
  addCondition,
  addStep,
  canAddCondition,
  canAddStep,
  canRemoveCondition,
  canRemoveStep,
  changeCondition,
  changeStep,
  checkDraft,
  draftFromParam,
  type FunnelDraft,
  moveStep,
  removeCondition,
  removeStep,
} from "./funnel-draft";
import { MAX_FUNNEL_STEPS, MAX_STEPS_PARAM_LENGTH, MIN_FUNNEL_STEPS } from "./funnel-steps";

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

const pathsOf = (draft: FunnelDraft): readonly string[] => draft.steps.map((step) => step.path);

const threeSteps = (): FunnelDraft => draftFromParam(wire([{ path: "/a" }, { path: "/b" }, { path: "/c" }]));

const keyAt = (draft: FunnelDraft, index: number): number => draft.steps[index]?.key ?? -1;

describe("editing a draft", () => {
  it("adds a blank page step at the end with a key no other step or condition has", () => {
    const draft = threeSteps();
    const added = addStep(draft);

    expect(added.steps.at(-1)).toMatchObject(blank);
    const keys = added.steps.flatMap((step) => [step.key, ...step.conditions.map((condition) => condition.key)]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it(`adds no step past ${MAX_FUNNEL_STEPS} and removes none below ${MIN_FUNNEL_STEPS}`, () => {
    const full = draftFromParam(wire(Array.from({ length: MAX_FUNNEL_STEPS }, (_, index) => ({ path: `/${String(index)}` }))));
    const least = draftFromParam(wire([{ path: "/a" }, { path: "/b" }]));

    expect(canAddStep(full)).toBe(false);
    expect(addStep(full)).toEqual(full);
    expect(canRemoveStep(least)).toBe(false);
    expect(removeStep(least, keyAt(least, 0))).toEqual(least);
    expect(canAddStep(least)).toBe(true);
    expect(canRemoveStep(threeSteps())).toBe(true);
  });

  it("removes the step with the given key", () => {
    const draft = threeSteps();
    expect(pathsOf(removeStep(draft, keyAt(draft, 1)))).toEqual(["/a", "/c"]);
  });

  it("moves a step up or down by one and not past either end", () => {
    const draft = threeSteps();

    expect(pathsOf(moveStep(draft, keyAt(draft, 2), -1))).toEqual(["/a", "/c", "/b"]);
    expect(pathsOf(moveStep(draft, keyAt(draft, 0), 1))).toEqual(["/b", "/a", "/c"]);
    expect(moveStep(draft, keyAt(draft, 0), -1)).toEqual(draft);
    expect(moveStep(draft, keyAt(draft, 2), 1)).toEqual(draft);
  });

  it("changes only the step with the given key", () => {
    const draft = threeSteps();
    const changed = changeStep(draft, keyAt(draft, 1), { kind: "event", event: "signup" });

    expect(changed.steps[1]).toMatchObject({ kind: "event", event: "signup", path: "/b" });
    expect(pathsOf(changed)).toEqual(["/a", "/b", "/c"]);
    expect(changed.steps[0]).toEqual(draft.steps[0]);
  });

  it(`adds up to ${MAX_CONDITIONS} blank conditions to a step and keeps at least one`, () => {
    const draft = draftFromParam(wire([{ events: [paid] }, { path: "/" }]));
    const key = keyAt(draft, 0);
    const conditionsOf = (edited: FunnelDraft) => edited.steps[0]?.conditions ?? [];
    const full = Array.from({ length: MAX_CONDITIONS + 2 }).reduce<FunnelDraft>((edited) => addCondition(edited, key), draft);

    expect(conditionsOf(addCondition(draft, key)).at(-1)).toMatchObject({ operator: "equals", values: "", not: false, ignoreCase: false });
    expect(conditionsOf(full)).toHaveLength(MAX_CONDITIONS);
    expect(canAddCondition(full.steps[0])).toBe(false);
    expect(canRemoveCondition(draft.steps[0])).toBe(false);
    const only = conditionsOf(draft)[0]?.key ?? -1;
    expect(removeCondition(draft, key, only)).toEqual(draft);
    const second = conditionsOf(full)[1]?.key ?? -1;
    expect(conditionsOf(removeCondition(full, key, second)).map((condition) => condition.key)).not.toContain(second);
    expect(conditionsOf(removeCondition(full, key, second))).toHaveLength(MAX_CONDITIONS - 1);
  });

  it("changes only the condition with the given key", () => {
    const draft = draftFromParam(wire([{ events: [paid, { ...paid, op: "contains" }] }, { path: "/" }]));
    const [first, second] = draft.steps[0]?.conditions ?? [];
    const changed = changeCondition(draft, keyAt(draft, 0), second?.key ?? -1, { operator: "glob", values: "a*" });

    expect(changed.steps[0]?.conditions).toEqual([first, { ...second, operator: "glob", values: "a*" }]);
  });
});
