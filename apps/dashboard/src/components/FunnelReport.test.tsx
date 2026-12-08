// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import { type ApiRow, failOnce, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { FunnelReport } from "./FunnelReport";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const STEPS = '[{"path":"/"},{"path":"/pricing"},{"event":"signup"}]';
const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example" };
const comparison = { compare: "previous_period" } as const;
const stateWith = (steps?: string): DashboardState => ({ range: { days: 30 }, filters: { location: "ES" }, ...(steps ? { steps } : {}) });

const rows: readonly ApiRow[] = [
  { step: 1, sessions: 1200, percent_of_start: 100, percent_of_previous: null, dropped_sessions: 0, bar_percent: 100 },
  { step: 2, sessions: 300, percent_of_start: 27, percent_of_previous: 28, dropped_sessions: 911, bar_percent: 37 },
  { step: 3, sessions: 42, percent_of_start: 3.7, percent_of_previous: 14, dropped_sessions: 263, bar_percent: 9 },
];

const compared: readonly ApiRow[] = [
  { ...rows[0], sessions_change: 200, sessions_growth_percent: 21, percent_of_start_change: 0 },
  { ...rows[1], sessions_change: -100, sessions_growth_percent: -25, percent_of_start_change: -15 },
  { ...rows[2], sessions_change: 22, sessions_growth_percent: 110, percent_of_start_change: 1.5 },
];

const ignore = (): void => undefined;

const stepItems = async () => within(await screen.findByRole("list", { name: "Funnel steps" })).getAllByRole("listitem");

describe("FunnelReport", () => {
  it("without steps asks for nothing and links to an example funnel that keeps the range and filters", () => {
    const api = installFakeApi({ funnel: rows });
    render(<FunnelReport onChange={ignore} state={stateWith()} params={params} />);

    const example = screen.getByRole("link", { name: /example funnel/i });
    const href = new URL(example.getAttribute("href") ?? "", "http://x");
    expect(href.pathname).toBe("/funnels");
    expect(href.searchParams.get("days")).toBe("30");
    expect(href.searchParams.get("location")).toBe("ES");
    expect(href.searchParams.get("steps")).not.toBeNull();
    expect(api.requestsTo("funnel")).toHaveLength(0);
  });

  it("explains invalid steps and asks for nothing", () => {
    const api = installFakeApi({ funnel: rows });
    render(<FunnelReport onChange={ignore} state={stateWith('[{"path":"/"}]')} params={params} />);

    expect(screen.getByRole("alert").textContent).toContain("give 2 to 8 steps");
    expect(api.requestsTo("funnel")).toHaveLength(0);
  });

  it("asks for the checked steps and shows each step's figures as the API gives them", async () => {
    const api = installFakeApi({ funnel: rows });
    render(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} />);

    const [first, second, third] = await stepItems();
    expect(first?.textContent).toContain("1,200");
    expect(first?.textContent).not.toContain("dropped");
    expect(second?.textContent).toContain("/pricing");
    expect(second?.textContent).toContain("27% of start");
    expect(second?.textContent).toContain("911 dropped");
    expect(third?.textContent).toContain("signup");
    expect(third?.textContent).toContain("3.7% of start");
    expect(second?.querySelector<HTMLElement>("[data-bar]")?.style.height).toBe("37%");
    const query = api.requestsTo("funnel")[0];
    expect(JSON.parse(query?.get("steps") ?? "null")).toEqual(JSON.parse(STEPS));
    expect(query?.get("domain")).toBe("a.example");
    expect(query?.get("include_previous_period")).toBeNull();
  });

  it("compares the first step by sessions and later steps by points of the start", async () => {
    const api = installFakeApi({ funnel: compared });
    render(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} comparison={comparison} />);

    const [first, second, third] = await stepItems();
    expect(first?.textContent).toContain("+21% (+200)");
    expect(second?.textContent).toContain("-15 pp");
    expect(second?.textContent).not.toContain("-100");
    expect(third?.textContent).toContain("+1.5 pp");
    const query = api.requestsTo("funnel")[0];
    expect(query?.get("include_previous_period")).toBe("true");
    expect(query?.get("compare")).toBe("previous_period");
  });

  it("says nobody started instead of drawing empty bars", async () => {
    installFakeApi({
      funnel: [
        { step: 1, sessions: 0, percent_of_start: null, percent_of_previous: null, dropped_sessions: 0, bar_percent: 0 },
        { step: 2, sessions: 0, percent_of_start: null, percent_of_previous: null, dropped_sessions: 0, bar_percent: 0 },
      ],
    });
    render(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} />);

    expect(await screen.findByText(/No sessions reached the first step/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Funnel steps" })).toBeNull();
  });
  it("drops the last funnel's figures as soon as the steps change", async () => {
    installFakeApi({ funnel: rows });
    const { rerender } = render(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} />);
    await screen.findByText("1,200");

    rerender(<FunnelReport onChange={ignore} state={stateWith('[{"path":"/blog"},{"event":"subscribe"}]')} params={params} />);

    expect(screen.queryByText("1,200")).toBeNull();
    expect(screen.queryByText("/pricing")).toBeNull();
  });
  it("drops the last comparison's changes as soon as the compared period changes", async () => {
    installFakeApi({ funnel: compared });
    const { rerender } = render(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} comparison={comparison} />);
    await screen.findByText(/\+21% \(\+200\)/);

    rerender(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} comparison={{ compare: "previous_year" }} />);

    expect(screen.queryByText(/\+21% \(\+200\)/)).toBeNull();
    expect(screen.queryByText("1,200")).toBeNull();
  });
  it("shows no change and asks for no comparison when compare is off, even if the API sent one", async () => {
    const api = installFakeApi({ funnel: compared });
    render(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} />);

    const [first, second] = await stepItems();
    expect(first?.textContent).not.toContain("+21%");
    expect(second?.textContent).not.toContain("-15 pp");
    const query = api.requestsTo("funnel")[0];
    expect(query?.get("include_previous_period")).toBeNull();
    expect(query?.get("compare")).toBeNull();
  });
  it("still shows how the start changed when nobody started this period but some did before", async () => {
    installFakeApi({
      funnel: [
        { step: 1, sessions: 0, percent_of_start: null, percent_of_previous: null, dropped_sessions: 0, bar_percent: 0, sessions_change: -40, sessions_growth_percent: -100, percent_of_start_change: null },
        { step: 2, sessions: 0, percent_of_start: null, percent_of_previous: null, dropped_sessions: 0, bar_percent: 0, sessions_change: -10, sessions_growth_percent: -100, percent_of_start_change: null },
      ],
    });
    render(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} comparison={comparison} />);

    const empty = await screen.findByText(/No sessions reached the first step/);
    expect(empty.closest("section")?.textContent).toContain("-100% (-40)");
  });
  it("shows why a range is too long for a funnel", async () => {
    installFakeApi({ funnel: rows });
    failOnce("funnel", () => true, { status: 400, error: "A funnel covers at most 366 days" });
    render(<FunnelReport onChange={ignore} state={stateWith(STEPS)} params={params} />);

    expect(await screen.findByText(/A funnel covers at most 366 days/)).toBeTruthy();
  });
  it("puts the builder above the funnel, and a funnel shown from it is written with the rest of the state", async () => {
    installFakeApi({ funnel: rows });
    const picked: DashboardState[] = [];
    render(<FunnelReport onChange={(next) => picked.push(next)} state={stateWith(STEPS)} params={params} />);

    const builder = screen.getByRole("region", { name: "Build the funnel" });
    const funnel = await screen.findByRole("list", { name: "Funnel steps" });
    expect(builder.compareDocumentPosition(funnel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.setup().click(within(builder).getByRole("button", { name: "Move step 3 up" }));
    await userEvent.setup().click(within(builder).getByRole("button", { name: "Show funnel" }));

    expect(picked).toEqual([{ ...stateWith(STEPS), steps: '[{"path":"/"},{"event":"signup"},{"path":"/pricing"}]' }]);
  });

  it("offers the builder and an example funnel when there are no steps yet", () => {
    installFakeApi({ funnel: rows });
    render(<FunnelReport onChange={ignore} state={stateWith()} params={params} />);

    expect(screen.getByRole("region", { name: "Build the funnel" })).toBeTruthy();
    expect(screen.queryByText(/address bar/)).toBeNull();
  });
});
