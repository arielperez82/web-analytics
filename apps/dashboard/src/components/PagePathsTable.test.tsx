// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import { type ApiRow, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { PagePathsTable } from "./PagePathsTable";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const state: DashboardState = { range: { days: 7 }, filters: { page: "/pricing" } };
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

const manyRows = (count: number): readonly ApiRow[] =>
  Array.from({ length: count }, (_, index) => ({ pathname: `/p${String(index)}`, sessions: 1, bar_percent: 100, share_percent: 1 }));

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
    render(<PagePathsTable direction="next" state={{ ...state, filters: {} }} params={params} />);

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

  it("points the share change up, down or flat while keeping it neutral", async () => {
    const shareRow = (pathname: string, share_change: number): ApiRow => ({
      pathname, sessions: 5, previous_sessions: 5, sessions_change: 0, sessions_growth_percentage: 0, bar_percent: 50,
      previous_bar_percent: 50, status: "", share_percent: 40, previous_share_percent: 40 - share_change, share_change,
    });
    installFakeApi({ next_pages: [shareRow("/up", 10), shareRow("/down", -10), shareRow("/same", 0)] });
    render(<PagePathsTable direction="next" state={state} params={params} comparison={comparison} />);

    const badgeIn = async (pathname: string) => {
      const badge = (await screen.findByText(pathname)).closest("tr")?.querySelector(".ds-badge");
      if (!badge) throw new Error(`no badge on the row of ${pathname}`);
      return badge;
    };
    const [up, down, same] = [await badgeIn("/up"), await badgeIn("/down"), await badgeIn("/same")];

    expect([up, down, same].map((badge) => badge.getAttribute("data-tone"))).toEqual(["neutral", "neutral", "neutral"]);
    expect(up.textContent).toContain("▲");
    expect(up.textContent).toContain("+10 pp");
    expect(down.textContent).toContain("▼");
    expect(down.textContent).toContain("-10 pp");
    expect(same.textContent).toContain("–");
    expect(same.textContent).not.toMatch(/[▲▼]/);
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

  it("shows a hundred pages at first and asks for a hundred more", async () => {
    const api = installFakeApi({ next_pages: (query) => manyRows(Number(query.get("limit"))) });
    render(<PagePathsTable direction="next" state={state} params={params} />);

    await screen.findByText("/p0");
    expect(api.requestsTo("next_pages")[0]?.get("limit")).toBe("100");
    await userEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(api.requestsTo("next_pages").map((query) => query.get("limit"))).toContain("200");
  });

  it("starts again at a hundred when another page is chosen", async () => {
    const api = installFakeApi({ next_pages: (query) => manyRows(Number(query.get("limit"))) });
    const view = render(<PagePathsTable direction="next" state={state} params={params} />);
    await userEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByText("/p199");

    view.rerender(<PagePathsTable direction="next" state={{ ...state, filters: { page: "/docs" } }} params={params} />);

    await screen.findByText("/p0");
    const docsRequests = api.requestsTo("next_pages").filter((query) => query.get("pathname") === "/docs");
    expect(docsRequests.map((query) => query.get("limit"))).toEqual(["100"]);
  });

  it("stops offering more at a thousand rows", async () => {
    installFakeApi({ previous_pages: (query) => manyRows(Number(query.get("limit"))) });
    render(<PagePathsTable direction="previous" state={state} params={params} />);

    await screen.findByText("/p0");
    for (let step = 0; step < 9; step += 1) await userEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByText("/p999");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
