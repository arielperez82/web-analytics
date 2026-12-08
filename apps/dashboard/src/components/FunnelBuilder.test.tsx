// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import { MAX_CONDITIONS } from "@/lib/event-match";
import { MAX_FUNNEL_STEPS, MIN_FUNNEL_STEPS } from "@/lib/funnel-steps";

import { FunnelBuilder } from "./FunnelBuilder";

afterEach(cleanup);

const wire = (steps: unknown): string => JSON.stringify(steps);

const stateWith = (steps?: string): DashboardState => ({
  range: { days: 30 },
  compare: "previous_year",
  filters: { location: "ES" },
  ...(steps === undefined ? {} : { steps }),
});

const renderBuilder = (state: DashboardState = stateWith()) => {
  const picked: DashboardState[] = [];
  const view = render(<FunnelBuilder state={state} onChange={(next) => picked.push(next)} />);
  return { picked, view, user: userEvent.setup() };
};

const builder = () => screen.getByRole("region", { name: "Build the funnel" });
const step = (number: number) => within(builder()).getByRole("group", { name: `Step ${String(number)}` });
const field = (number: number, label: string) => within(step(number)).getByLabelText<HTMLInputElement>(label);
const button = (name: string) => within(builder()).getByRole("button", { name });
const paths = () => within(builder()).getAllByLabelText<HTMLInputElement>("Page path").map((input) => input.value);
const announced = () => within(builder()).getByRole("status").textContent;
const threeSteps = wire([{ path: "/a" }, { path: "/b" }, { path: "/c" }]);
const conditionField = (stepNumber: number, number: number, label: string) =>
  within(within(step(stepNumber)).getByRole("group", { name: `Condition ${String(number)}` })).getByLabelText<HTMLInputElement>(label);
const paid = { op: "starts_with", values: ["checkout_", "pay_"], not: true, ignore_case: true };
const showFunnel = () => within(builder()).getByRole("button", { name: "Show funnel" });

describe("FunnelBuilder", () => {
  it("shows the steps from the address and writes the edited steps, keeping the rest of the state", async () => {
    const state = stateWith(wire([{ path: "/" }, { event: "signup" }]));
    const { picked, user } = renderBuilder(state);

    expect(field(1, "Page path").value).toBe("/");
    expect(field(2, "Event name").value).toBe("signup");
    expect(within(step(2)).getByLabelText<HTMLSelectElement>("Step type").value).toBe("event");

    await user.clear(field(1, "Page path"));
    await user.type(field(1, "Page path"), "/pricing");
    await user.click(showFunnel());

    expect(picked).toEqual([{ ...state, steps: wire([{ path: "/pricing" }, { event: "signup" }]) }]);
  });

  it("starts with two blank page steps and writes nothing until the funnel is shown", () => {
    const { picked } = renderBuilder();

    expect(within(builder()).getAllByRole("group", { name: /^Step \d$/ })).toHaveLength(2);
    expect(field(1, "Page path").value).toBe("");
    expect(field(2, "Page path").value).toBe("");
    expect(picked).toEqual([]);
  });

  it("shows the funnel when Enter is pressed in a field", async () => {
    const { picked, user } = renderBuilder();

    await user.type(field(1, "Page path"), "/");
    await user.type(field(2, "Page path"), "/pricing{Enter}");

    expect(picked).toEqual([{ ...stateWith(), steps: wire([{ path: "/" }, { path: "/pricing" }]) }]);
  });

  it("refuses steps the report would refuse, says why, and writes nothing", async () => {
    const { picked, user } = renderBuilder();

    await user.type(field(1, "Page path"), "/pricing");
    await user.type(field(2, "Page path"), "/pricing/");
    await user.click(showFunnel());

    expect(within(builder()).getByRole("alert").textContent).toContain("a step may not repeat the step right before it");
    expect(picked).toEqual([]);
  });

  it("drops the reason once the steps are edited again", async () => {
    const { user } = renderBuilder();
    await user.click(showFunnel());
    expect(within(builder()).getByRole("alert").textContent).toContain("Step 1 needs a path");

    await user.type(field(1, "Page path"), "/");

    expect(within(builder()).queryByRole("alert")).toBeNull();
  });

  it("follows steps that arrive from the address, and keeps focus after showing its own", async () => {
    const { picked, view, user } = renderBuilder(stateWith(wire([{ path: "/a" }, { path: "/b" }])));

    view.rerender(<FunnelBuilder state={stateWith(wire([{ path: "/x" }, { event: "y" }]))} onChange={(next) => picked.push(next)} />);
    expect(field(1, "Page path").value).toBe("/x");
    expect(field(2, "Event name").value).toBe("y");

    await user.click(showFunnel());
    const written = picked.at(-1) ?? stateWith();
    view.rerender(<FunnelBuilder state={written} onChange={(next) => picked.push(next)} />);

    expect(document.activeElement).toBe(showFunnel());
    expect(field(1, "Page path").value).toBe("/x");
  });

  it("adds a blank page step at the end and moves focus to it", async () => {
    const { user } = renderBuilder(stateWith(threeSteps));

    await user.click(button("Add a step"));

    expect(paths()).toEqual(["/a", "/b", "/c", ""]);
    expect(document.activeElement).toBe(within(step(4)).getByLabelText("Step type"));
    expect(announced()).toBe("Step 4 added.");
  });

  it(`stops adding at ${MAX_FUNNEL_STEPS} steps and removing at ${MIN_FUNNEL_STEPS}`, () => {
    renderBuilder(stateWith(wire(Array.from({ length: MAX_FUNNEL_STEPS }, (_, index) => ({ path: `/${String(index)}` })))));
    expect(button("Add a step").hasAttribute("disabled")).toBe(true);
    expect(button("Remove step 1").hasAttribute("disabled")).toBe(false);
    cleanup();

    renderBuilder();
    expect(button("Add a step").hasAttribute("disabled")).toBe(false);
    expect(button("Remove step 1").hasAttribute("disabled")).toBe(true);
    expect(button("Remove step 2").hasAttribute("disabled")).toBe(true);
  });

  it("removes a step and moves focus to the step that took its place, or to Add after the last", async () => {
    const { user } = renderBuilder(stateWith(wire([{ path: "/a" }, { path: "/b" }, { path: "/c" }, { path: "/d" }])));

    await user.click(button("Remove step 2"));
    expect(paths()).toEqual(["/a", "/c", "/d"]);
    expect(document.activeElement).toBe(within(step(2)).getByLabelText("Step type"));
    expect(announced()).toBe("Step 2 removed.");

    await user.click(button("Remove step 3"));
    expect(paths()).toEqual(["/a", "/c"]);
    expect(document.activeElement).toBe(button("Add a step"));
  });

  it("moves a step up and down, keeping focus on the moved step, and writes the new order", async () => {
    const { picked, user } = renderBuilder(stateWith(threeSteps));
    expect(button("Move step 1 up").hasAttribute("disabled")).toBe(true);
    expect(button("Move step 3 down").hasAttribute("disabled")).toBe(true);

    await user.click(button("Move step 3 up"));
    expect(paths()).toEqual(["/a", "/c", "/b"]);
    expect(document.activeElement).toBe(button("Move step 2 up"));
    expect(announced()).toBe("Step 3 moved to step 2.");

    await user.keyboard("{Enter}");
    expect(paths()).toEqual(["/c", "/a", "/b"]);
    expect(document.activeElement).toBe(button("Move step 1 down"));

    await user.click(button("Move step 2 down"));
    expect(paths()).toEqual(["/c", "/b", "/a"]);
    expect(document.activeElement).toBe(button("Move step 3 up"));

    await user.click(showFunnel());
    expect(picked.at(-1)?.steps).toBe(wire([{ path: "/c" }, { path: "/b" }, { path: "/a" }]));
  });

  it("builds an event-matching step from conditions and writes them", async () => {
    const { picked, user } = renderBuilder(stateWith(wire([{ path: "/" }, { path: "/b" }])));

    await user.selectOptions(within(step(2)).getByLabelText("Step type"), "Event matching");
    await user.selectOptions(conditionField(2, 1, "Match"), "starts with");
    await user.type(conditionField(2, 1, "Values"), "signup_, register_");
    await user.click(conditionField(2, 1, "Any case"));
    await user.click(within(step(2)).getByRole("button", { name: "Add a condition" }));
    expect(document.activeElement).toBe(conditionField(2, 2, "Match"));
    await user.selectOptions(conditionField(2, 2, "Match"), "ends with");
    await user.type(conditionField(2, 2, "Values"), "_test");
    await user.click(conditionField(2, 2, "Not"));
    await user.click(showFunnel());

    expect(picked.at(-1)?.steps).toBe(
      wire([
        { path: "/" },
        {
          events: [
            { op: "starts_with", values: ["signup_", "register_"], not: false, ignore_case: true },
            { op: "ends_with", values: ["_test"], not: true, ignore_case: false },
          ],
        },
      ]),
    );
  });

  it("shows the conditions from the address and writes them back unchanged", async () => {
    const steps = wire([{ events: [paid, { op: "glob", values: ["a*"], not: false, ignore_case: false }] }, { event: "x" }]);
    const { picked, user } = renderBuilder(stateWith(steps));

    expect(conditionField(1, 1, "Match").value).toBe("startsWith");
    expect(conditionField(1, 1, "Values").value).toBe("checkout_, pay_");
    expect(conditionField(1, 1, "Not").checked).toBe(true);
    expect(conditionField(1, 1, "Any case").checked).toBe(true);
    expect(conditionField(1, 2, "Match").value).toBe("glob");
    await user.click(showFunnel());

    expect(picked.at(-1)?.steps).toBe(steps);
  });

  it(`keeps one to ${MAX_CONDITIONS} conditions and moves focus to Add after a removal`, async () => {
    const { user } = renderBuilder(stateWith(wire([{ events: [paid, { ...paid, op: "contains" }] }, { event: "x" }])));
    const conditionButton = (name: string) => within(step(1)).getByRole("button", { name });

    await user.click(conditionButton("Remove condition 1"));
    expect(conditionField(1, 1, "Match").value).toBe("contains");
    expect(document.activeElement).toBe(conditionButton("Add a condition"));
    expect(conditionButton("Remove condition 1").hasAttribute("disabled")).toBe(true);

    await Array.from({ length: MAX_CONDITIONS - 1 }).reduce<Promise<void>>(
      (previous) => previous.then(() => user.click(conditionButton("Add a condition"))),
      Promise.resolve(),
    );
    expect(within(step(1)).getAllByRole("group", { name: /^Condition \d$/ })).toHaveLength(MAX_CONDITIONS);
    expect(conditionButton("Add a condition").hasAttribute("disabled")).toBe(true);
  });

  it("names every field by its label alone, not by the choices inside it", () => {
    renderBuilder(stateWith(wire([{ path: "/" }, { events: [paid] }])));

    expect(within(step(1)).getByRole("combobox", { name: "Step type" })).toBeTruthy();
    expect(within(step(1)).getByRole("textbox", { name: "Page path" })).toBeTruthy();
    expect(within(step(2)).getByRole("combobox", { name: "Step type" })).toBeTruthy();
    expect(within(step(2)).getByRole("combobox", { name: "Match" })).toBeTruthy();
    expect(within(step(2)).getByRole("textbox", { name: "Values" })).toBeTruthy();
  });

  it("keeps the edited steps and the focused field while the address catches up with what it wrote", async () => {
    const before = stateWith(wire([{ path: "/a" }, { path: "/b" }]));
    const { picked, view, user } = renderBuilder(before);
    const rerender = (state: DashboardState) => view.rerender(<FunnelBuilder state={state} onChange={(next) => picked.push(next)} />);

    await user.clear(field(1, "Page path"));
    await user.type(field(1, "Page path"), "/x{Enter}");
    const typedInto = field(1, "Page path");
    rerender(before);

    expect(field(1, "Page path").value).toBe("/x");
    rerender(picked.at(-1) ?? before);
    expect(field(1, "Page path").value).toBe("/x");
    expect(document.activeElement).toBe(typedInto);
  });
});
