// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import { type ApiRow, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { PagePathsTable } from "./PagePathsTable";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const state: DashboardState = { range: { days: 7 }, filters: {}, page: "/pricing" };
const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example" };
const comparison = { compare: "previous_period" } as const;

const nextRows: readonly ApiRow[] = [
  { pathname: "/signup", sessions: 30, bar_percent: 100, share_percent: 60 },
  { pathname: "(exit)", sessions: 10, bar_percent: 33.33, share_percent: 20 },
];

const comparedRows: readonly ApiRow[] = [
  {
    pathname: "/signup", sessions: 30, previous_sessions: 20, sessions_change: 10, sessions_growth_percentage: 50, bar_percent: 100,
    previous_bar_percent: 66.67, status: "", share_percent: 60, previous_share_percent: 50, share_change: 10,
  },
  {
    pathname: "/docs", sessions: 0, previous_sessions: 4, sessions_change: -4, sessions_growth_percentage: -100, bar_percent: 0,
    previous_bar_percent: 13.33, status: "gone", share_percent: null, previous_share_percent: 10, share_change: null,
  },
];

describe("PagePathsTable", () => {
  it("asks for the pages after the chosen page, and shows sessions and share as the API gives them", async () => {
    const api = installFakeApi({ next_pages: nextRows });
    render(<PagePathsTable direction="next" state={state} params={params} />);

    await screen.findByText("/signup");
    expect(api.requestsTo("next_pages")[0]?.get("pathname")).toBe("/pricing");
    expect(screen.getByRole("heading", { name: "Next pages" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Next page", "Sessions", "Share"]);
    const row = screen.getByText("/signup").closest("tr") as HTMLElement;
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["/signup", "30", "60%"]);
    expect(screen.getByText("(exit)")).toBeTruthy();
  });

  it("asks for the pages before the chosen page", async () => {
    const api = installFakeApi({ previous_pages: [{ pathname: "(entry)", sessions: 5, bar_percent: 100, share_percent: 50 }] });
    render(<PagePathsTable direction="previous" state={state} params={params} />);

    await screen.findByText("(entry)");
    expect(api.requestsTo("previous_pages")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Previous pages" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader")[0]?.textContent).toBe("Previous page");
  });

  it("asks nothing and says to choose a page when none is chosen", () => {
    const api = installFakeApi({ next_pages: nextRows });
    render(<PagePathsTable direction="next" state={{ ...state, page: undefined }} params={params} />);

    expect(api.requestsTo("next_pages")).toHaveLength(0);
    expect(screen.getByText(/choose a page/i)).toBeTruthy();
  });

  it("shows the share change in points without calling it good or bad", async () => {
    installFakeApi({ next_pages: comparedRows });
    render(<PagePathsTable direction="next" state={state} params={params} comparison={comparison} />);

    const row = (await screen.findByText("/signup")).closest("tr") as HTMLElement;
    const badge = within(row).getByText("+10 pp").closest(".ds-badge");
    expect(badge?.getAttribute("data-tone")).toBe("neutral");
    expect(within(row).getByText("+50% (+10)")).toBeTruthy();
  });

  it("shows no share for a step absent from a period", async () => {
    installFakeApi({ next_pages: comparedRows });
    render(<PagePathsTable direction="next" state={state} params={params} comparison={comparison} />);

    const gone = (await screen.findByText("/docs")).closest("tr") as HTMLElement;
    expect(within(gone).getAllByRole("cell")[2]?.textContent).toBe("–");
    expect(within(gone).getByText(/Gone/)).toBeTruthy();
  });

  it("offers no See all link", async () => {
    installFakeApi({ next_pages: nextRows });
    render(<PagePathsTable direction="next" state={state} params={params} />);

    await screen.findByText("/signup");
    expect(screen.queryByRole("link", { name: "See all" })).toBeNull();
  });
});
