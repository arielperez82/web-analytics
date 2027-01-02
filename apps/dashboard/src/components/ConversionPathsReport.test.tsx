// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import type { Goal } from "@/lib/goals";
import { type ApiRow, failOnce, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { ConversionPathsReport } from "./ConversionPathsReport";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const GOALS: readonly Goal[] = [
  { name: "Signed up", path: "/welcome/done", denominator: "visitor" },
  { name: "Real signups", events: [{ operator: "startsWith", values: ["signup_"], not: false, ignoreCase: false }] },
];

const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example" };
const comparison = { compare: "previous_period" } as const;
const stateWith = (extra: Partial<DashboardState> = {}): DashboardState => ({ range: { days: 30 }, filters: {}, ...extra });

const rows: readonly ApiRow[] = [
  { steps: ["(entry)", "/home", "/pricing"], sessions: 40, share_percent: 50, conversions: 80, bar_percent: 100 },
  { steps: ["/blog", "/docs", "/pricing"], sessions: 10, share_percent: 12.5, conversions: 80, bar_percent: 25 },
];

const compared: readonly ApiRow[] = [
  { ...rows[0], previous_sessions: 30, previous_share_percent: 60, share_change: -10, previous_conversions: 50, status: "" },
  { ...rows[1], previous_sessions: 0, previous_share_percent: null, share_change: null, previous_conversions: 50, status: "new" },
  { steps: ["(entry)", "/old"], sessions: 0, share_percent: null, conversions: 80, bar_percent: 0, previous_sessions: 20, previous_share_percent: 40, share_change: null, previous_conversions: 50, status: "gone" },
];

const report = (props: Partial<Parameters<typeof ConversionPathsReport>[0]> = {}) => (
  <ConversionPathsReport goals={GOALS} goalErrors={[]} state={stateWith()} params={params} onChange={() => undefined} {...props} />
);

const pathItems = async () => {
  const list = await screen.findByRole("list", { name: "Conversion paths" });
  return [...list.children].filter((child): child is HTMLElement => child instanceof HTMLElement);
};

const stepsOf = (item: HTMLElement | undefined) => {
  if (item === undefined) throw new Error("there is no such path in the list");
  return within(item).getByRole("list", { name: "Steps" });
};

describe("ConversionPathsReport", () => {
  it("without goals explains where they come from and asks for nothing", () => {
    const api = installFakeApi({ conversion_paths: rows });
    render(report({ goals: [] }));

    expect(screen.getByText(/Add goals in the dashboard's settings/)).toBeTruthy();
    expect(api.requestsTo("conversion_paths")).toHaveLength(0);
  });

  it("shows why a goal could not be read", () => {
    installFakeApi({ conversion_paths: rows });
    render(report({ goalErrors: ["Goal 3 needs a name"] }));

    expect(screen.getByText("Goal 3 needs a name")).toBeTruthy();
  });

  it("asks for the first goal at the default depth and shows each path ending at the goal, with the API's figures", async () => {
    const api = installFakeApi({ conversion_paths: rows });
    render(report());

    const [first, second] = await pathItems();
    expect(within(stepsOf(first)).getAllByRole("listitem").map((step) => step.textContent)).toEqual(["Entry", "/home", "/pricing", "Signed up"]);
    expect(first?.textContent).toContain("40");
    expect(first?.textContent).toContain("50%");
    expect(second?.querySelector<HTMLElement>("[data-bar]")?.style.width).toBe("25%");
    expect(screen.getByText(/80 converting sessions/)).toBeTruthy();
    const query = api.requestsTo("conversion_paths")[0];
    expect(query?.get("goal_path")).toBe("/welcome/done");
    expect(query?.get("depth")).toBe("3");
    expect(query?.get("domain")).toBe("a.example");
    expect(query?.has("goal_denominator")).toBe(false);
    expect(query?.get("include_previous_period")).toBeNull();
  });

  it("draws the goal's flows at the chosen depth above the list, the list giving each path in words", async () => {
    const api = installFakeApi({
      conversion_paths: rows,
      conversion_flows: [
        { from_column: 1, from_step: "(entry)", to_column: 0, to_step: "(goal)", sessions: 80, share_percent: 100, from_sessions: 80, from_share_percent: 100, to_sessions: 80, to_share_percent: 100, conversions: 80 },
      ],
    });
    render(report({ state: stateWith({ depth: 2 }), comparison }));

    const diagram = await screen.findByRole("group", { name: /Flow of converting sessions to Signed up/ });
    const list = await screen.findByRole("list", { name: "Conversion paths" });
    expect(diagram.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/The list below gives each path in full/)).toBeTruthy();
    const query = api.requestsTo("conversion_flows")[0];
    expect(query?.get("depth")).toBe("2");
    expect(query?.get("goal_path")).toBe("/welcome/done");
    expect(query?.has("compare")).toBe(false);
  });

  it("marks a path that began further back than the depth with a step standing for the earlier pages", async () => {
    installFakeApi({ conversion_paths: rows });
    render(report());

    const [, second] = await pathItems();
    const [earlier] = within(stepsOf(second)).getAllByRole("listitem");
    expect(earlier?.textContent).toBe("…");
    expect(earlier?.getAttribute("aria-label")).toBe("Earlier pages");
  });

  it("asks for the goal and depth the URL names", async () => {
    const api = installFakeApi({ conversion_paths: rows });
    render(report({ state: stateWith({ goal: "Real signups", depth: 5 }) }));

    await pathItems();
    const query = api.requestsTo("conversion_paths")[0];
    expect(JSON.parse(query?.get("goal_event_match") ?? "null")).toEqual([{ op: "starts_with", values: ["signup_"], not: false, ignore_case: false }]);
    expect(query?.has("goal_path")).toBe(false);
    expect(query?.get("depth")).toBe("5");
  });

  it("falls back to the first goal when the URL names one that is not configured", async () => {
    const api = installFakeApi({ conversion_paths: rows });
    render(report({ state: stateWith({ goal: "Gone goal" }) }));

    await pathItems();
    expect(api.requestsTo("conversion_paths")[0]?.get("goal_path")).toBe("/welcome/done");
    expect((screen.getByLabelText("Goal") as HTMLSelectElement).value).toBe("Signed up");
  });

  it("hands a chosen goal and depth back to keep in the URL", () => {
    installFakeApi({ conversion_paths: rows });
    const onChange = vi.fn();
    const state = stateWith({ depth: 2 });
    render(report({ state, onChange }));

    fireEvent.change(screen.getByLabelText("Goal"), { target: { value: "Real signups" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Pages before the goal" })).getByRole("button", { name: "4" }));

    expect(onChange).toHaveBeenCalledWith({ ...state, goal: "Real signups" });
    expect(onChange).toHaveBeenCalledWith({ ...state, depth: 4 });
  });

  it("compares each path's share in points and says which paths are new or gone", async () => {
    const api = installFakeApi({ conversion_paths: compared });
    render(report({ comparison }));

    const [first, second, third] = await pathItems();
    expect(first?.textContent).toContain("-10 pp");
    expect(second?.textContent).toContain("New");
    expect(third?.textContent).toContain("Gone (was 20)");
    expect(third?.textContent).toContain("–");
    expect(screen.getByText(/50 in the previous period/)).toBeTruthy();
    const query = api.requestsTo("conversion_paths")[0];
    expect(query?.get("include_previous_period")).toBe("true");
    expect(query?.get("compare")).toBe("previous_period");
  });

  it("offers more paths once a full page has come back, asking for a larger page", async () => {
    const many: readonly ApiRow[] = Array.from({ length: 100 }, (_, index) => ({
      steps: ["(entry)", `/p${String(index)}`],
      sessions: 1,
      share_percent: 1,
      conversions: 100,
      bar_percent: 100,
    }));
    const api = installFakeApi({ conversion_paths: many });
    render(report());
    expect(await pathItems()).toHaveLength(100);

    fireEvent.click(screen.getByRole("button", { name: "Show more" }));

    await vi.waitFor(() => expect(api.requestsTo("conversion_paths").at(-1)?.get("limit")).toBe("200"));
  });

  it("offers no more paths when fewer than a page came back", async () => {
    installFakeApi({ conversion_paths: rows });
    render(report());
    await pathItems();

    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("shows why the range is too long for conversion paths", async () => {
    installFakeApi({ conversion_paths: rows });
    failOnce("conversion_paths", () => true, { status: 400, error: "Conversion paths cover at most 366 days" });
    render(report());

    expect(await screen.findByText(/Conversion paths cover at most 366 days/)).toBeTruthy();
  });

  it("drops the last goal's paths as soon as another goal is chosen", async () => {
    installFakeApi({ conversion_paths: rows });
    const { rerender } = render(report());
    await screen.findByText(/80 converting sessions/);

    rerender(report({ state: stateWith({ goal: "Real signups" }) }));

    expect(screen.queryByText(/80 converting sessions/)).toBeNull();
  });
});
