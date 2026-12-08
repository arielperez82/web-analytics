// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";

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
});
