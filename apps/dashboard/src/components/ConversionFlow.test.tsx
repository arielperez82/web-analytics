// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Goal } from "@/lib/goals";
import { type ApiRow, failOnce, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { ConversionFlow } from "./ConversionFlow";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const GOAL: Goal = { name: "Signed up", path: "/welcome/done", denominator: "visitor" };
const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example" };

const flow = (
  [fromStep, fromColumn]: readonly [string, number],
  [toStep, toColumn]: readonly [string, number],
  sessions: number,
  share: number,
  [fromSessions, fromShare]: readonly [number, number],
  [toSessions, toShare]: readonly [number, number],
): ApiRow => ({
  from_column: fromColumn,
  from_step: fromStep,
  to_column: toColumn,
  to_step: toStep,
  sessions,
  share_percent: share,
  from_sessions: fromSessions,
  from_share_percent: fromShare,
  to_sessions: toSessions,
  to_share_percent: toShare,
  conversions: 80,
});

const rows: readonly ApiRow[] = [
  flow(["(entry)", 2], ["/pricing", 1], 50, 62.5, [50, 62.5], [60, 75]),
  flow(["(earlier)", 2], ["/pricing", 1], 10, 12.5, [10, 12.5], [60, 75]),
  flow(["(entry)", 1], ["(goal)", 0], 20, 25, [20, 25], [80, 100]),
  flow(["/pricing", 1], ["(goal)", 0], 60, 75, [60, 75], [80, 100]),
];

const diagram = () => screen.findByRole("group", { name: /Flow of converting sessions to Signed up/ });
const items = async () => within(await diagram()).getAllByRole("img");
const named = async (name: RegExp) => within(await diagram()).getByRole("img", { name });

describe("ConversionFlow", () => {
  it("asks for the goal's flows at the depth chosen, for the current period alone", async () => {
    const api = installFakeApi({ conversion_flows: rows });
    render(<ConversionFlow goal={GOAL} depth={4} params={params} />);

    await diagram();
    const query = api.requestsTo("conversion_flows")[0];
    expect(query?.get("goal_path")).toBe("/welcome/done");
    expect(query?.get("depth")).toBe("4");
    expect(query?.get("domain")).toBe("a.example");
    expect(query?.has("goal_denominator")).toBe(false);
    expect(query?.has("include_previous_period")).toBe(false);
    expect(query?.has("compare")).toBe(false);
  });

  it("draws each step once and each flow, named with the API's sessions and share", async () => {
    installFakeApi({ conversion_flows: rows });
    render(<ConversionFlow goal={GOAL} depth={3} params={params} />);

    expect(await items()).toHaveLength(9);
    expect(await named(/^\/pricing, 1 step before Signed up: 60 sessions, 75% of converting sessions$/)).toBeTruthy();
    expect(await named(/^Signed up: 80 sessions, 100% of converting sessions$/)).toBeTruthy();
    expect(await named(/^Earlier pages, 2 steps before Signed up: 10 sessions, 12\.5% of converting sessions$/)).toBeTruthy();
    expect(await named(/^From Entry to \/pricing: 50 sessions, 62\.5% of converting sessions$/)).toBeTruthy();
  });

  it("labels each step on the diagram with its name", async () => {
    installFakeApi({ conversion_flows: rows });
    render(<ConversionFlow goal={GOAL} depth={3} params={params} />);

    const labels = [...(await diagram()).querySelectorAll("text")].map((text) => text.textContent);
    expect(labels.toSorted()).toEqual(["Earlier pages", "Entry", "Entry", "Signed up", "/pricing"].toSorted());
  });

  it("shows a step's figures from the API while it is hovered or focused", async () => {
    installFakeApi({ conversion_flows: rows });
    render(<ConversionFlow goal={GOAL} depth={3} params={params} />);

    fireEvent.mouseEnter(await named(/^\/pricing/));
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toContain("/pricing");
    expect(tip.textContent).toContain("60 sessions");
    expect(tip.textContent).toContain("75% of converting sessions");

    fireEvent.mouseLeave(await named(/^\/pricing/));
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.focus(await named(/^From Entry to \/pricing/));
    expect(screen.getByRole("tooltip").textContent).toContain("Entry → /pricing");
    expect(screen.getByRole("tooltip").textContent).toContain("50 sessions");
  });

  it("is one stop for Tab, and the arrow keys, Home and End walk its steps and flows", async () => {
    installFakeApi({ conversion_flows: rows });
    render(<ConversionFlow goal={GOAL} depth={3} params={params} />);

    const all = await items();
    expect(all.filter((item) => item.getAttribute("tabindex") === "0")).toHaveLength(1);
    const [first, second] = all;
    if (first === undefined || second === undefined) throw new Error("no items");
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toBe(all.at(-1));
    fireEvent.keyDown(document.activeElement ?? first, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("says why the flows could not load and offers a retry", async () => {
    installFakeApi({ conversion_flows: rows });
    failOnce("conversion_flows", () => true, { status: 400, error: "Conversion paths cover at most 366 days" });
    render(<ConversionFlow goal={GOAL} depth={3} params={params} />);

    expect(await screen.findByText(/Conversion paths cover at most 366 days/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await diagram()).toBeTruthy();
  });

  it("draws nothing when no session converted, leaving the list to say so", async () => {
    const api = installFakeApi({ conversion_flows: [] });
    const { container } = render(<ConversionFlow goal={GOAL} depth={3} params={params} />);

    await vi.waitFor(() => expect(screen.queryByText("Loading")).toBeNull());
    expect(api.requestsTo("conversion_flows")).toHaveLength(1);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toBe("");
  });
});
