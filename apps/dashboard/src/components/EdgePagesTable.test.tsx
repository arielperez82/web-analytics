// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import { type ApiRow, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { EdgePagesTable } from "./EdgePagesTable";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const state: DashboardState = { range: { days: 7 }, filters: {} };
const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example" };
const comparison = { compare: "previous_period" } as const;

const entryRows: readonly ApiRow[] = [
  { pathname: "/pricing", sessions: 40, bar_percent: 100, bounce_rate_percent: 62.5, landing_share_percent: 25 },
  { pathname: "/blog", sessions: 20, bar_percent: 50, bounce_rate_percent: 0, landing_share_percent: 12.5 },
];

const comparedEntryRows: readonly ApiRow[] = [
  {
    pathname: "/pricing", sessions: 40, previous_sessions: 30, sessions_change: 10, sessions_growth_percentage: 33.33,
    bar_percent: 100, previous_bar_percent: 75, status: "", bounce_rate_percent: 62.5, previous_bounce_rate_percent: 70, bounce_rate_change: -7.5,
    landing_share_percent: 25, previous_landing_share_percent: 20, landing_share_change: 5,
  },
  {
    pathname: "/launch", sessions: 5, previous_sessions: 0, sessions_change: 5, sessions_growth_percentage: 100,
    bar_percent: 12.5, previous_bar_percent: 0, status: "new", bounce_rate_percent: 40, previous_bounce_rate_percent: null, bounce_rate_change: null,
    landing_share_percent: 3.13, previous_landing_share_percent: 0, landing_share_change: 3.13,
  },
  {
    pathname: "/old", sessions: 0, previous_sessions: 9, sessions_change: -9, sessions_growth_percentage: -100,
    bar_percent: 0, previous_bar_percent: 22.5, status: "gone", bounce_rate_percent: null, previous_bounce_rate_percent: 50, bounce_rate_change: null,
    landing_share_percent: 0, previous_landing_share_percent: 6, landing_share_change: -6,
  },
];

const exitRows: readonly ApiRow[] = [{ pathname: "/checkout", sessions: 12, bar_percent: 100, exit_rate_percent: 66.67 }];

describe("EdgePagesTable", () => {
  it("lists entry pages with sessions, their share of all sessions and the bounce rate the API computed", async () => {
    const api = installFakeApi({ entry_pages: entryRows });
    render(<EdgePagesTable edge="entry" state={state} params={params} />);

    await screen.findByText("/pricing");
    expect(api.requestsTo("entry_pages")).toHaveLength(1);
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Entry page",
      "Sessions",
      "Landing share",
      "Bounce rate",
    ]);
    const row = screen.getByText("/pricing").closest("tr") as HTMLElement;
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["/pricing", "40", "25%", "62.5%"]);
  });

  it("shows each entry page's landing share change in points, where a higher share is better", async () => {
    installFakeApi({ entry_pages: comparedEntryRows });
    render(<EdgePagesTable edge="entry" state={state} params={params} comparison={comparison} />);

    const row = (await screen.findByText("/pricing")).closest("tr") as HTMLElement;
    expect(within(row).getAllByRole("cell")[2]?.textContent).toContain("25%");
    expect(within(row).getByText("+5 pp").closest(".ds-badge")?.getAttribute("data-tone")).toBe("good");
    const gone = screen.getByText("/old").closest("tr") as HTMLElement;
    expect(within(gone).getAllByRole("cell")[2]?.textContent).toContain("0%");
  });

  it("lists exit pages with exits and the exit rate", async () => {
    installFakeApi({ exit_pages: exitRows });
    render(<EdgePagesTable edge="exit" state={state} params={params} />);

    await screen.findByText("/checkout");
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Exit page", "Exits", "Exit rate"]);
    const row = screen.getByText("/checkout").closest("tr") as HTMLElement;
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["/checkout", "12", "66.67%"]);
  });

  it("asks for the previous period when comparing", async () => {
    const api = installFakeApi({ entry_pages: comparedEntryRows });
    render(<EdgePagesTable edge="entry" state={state} params={params} comparison={comparison} />);

    await screen.findByText("/pricing");
    expect(api.requestsTo("entry_pages")[0]?.get("include_previous_period")).toBe("true");
  });

  it("shows the session change and the rate change in points, where a lower bounce rate is better", async () => {
    installFakeApi({ entry_pages: comparedEntryRows });
    render(<EdgePagesTable edge="entry" state={state} params={params} comparison={comparison} />);

    const row = (await screen.findByText("/pricing")).closest("tr") as HTMLElement;
    expect(within(row).getByText("+33.33% (+10)")).toBeTruthy();
    expect(within(row).getByText("-7.5 pp")).toBeTruthy();
    expect(within(row).getByText("minus 7.5 percentage points")).toBeTruthy();
  });

  it("shows no rate for a page that was absent from a period, and no rate change", async () => {
    installFakeApi({ entry_pages: comparedEntryRows });
    render(<EdgePagesTable edge="entry" state={state} params={params} comparison={comparison} />);

    const fresh = (await screen.findByText("/launch")).closest("tr") as HTMLElement;
    expect(within(fresh).getByText("New")).toBeTruthy();
    expect(within(fresh).getAllByRole("cell")[3]?.querySelector(".ds-badge")).toBeNull();
    const gone = screen.getByText("/old").closest("tr") as HTMLElement;
    expect(within(gone).getByText(/Gone/)).toBeTruthy();
    expect(within(gone).getAllByRole("cell")[3]?.textContent).toBe("–");
  });

  it("sizes the bars from the percentages the API gives, both periods", async () => {
    installFakeApi({ entry_pages: comparedEntryRows });
    render(<EdgePagesTable edge="entry" state={state} params={params} comparison={comparison} />);

    await screen.findByText("/pricing");
    const row = screen.getByText("/pricing").closest("tr") as HTMLElement;
    expect(Array.from(row.querySelectorAll<HTMLElement>("span.bar")).map((bar) => bar.style.width)).toEqual(["100%", "75%"]);
  });

  it("shows a rate of zero as 0%, not as missing", async () => {
    installFakeApi({ entry_pages: entryRows });
    render(<EdgePagesTable edge="entry" state={state} params={params} />);

    const row = (await screen.findByText("/blog")).closest("tr") as HTMLElement;
    expect(within(row).getAllByRole("cell")[3]?.textContent).toBe("0%");
  });

  it("marks a lower bounce rate good and a higher one bad", async () => {
    installFakeApi({
      entry_pages: [
        { ...comparedEntryRows[0], pathname: "/better", bounce_rate_change: -7.5 },
        { ...comparedEntryRows[0], pathname: "/worse", bounce_rate_change: 7.5 },
      ],
    });
    render(<EdgePagesTable edge="entry" state={state} params={params} comparison={comparison} />);

    const tone = async (path: string) => {
      const row = (await screen.findByText(path)).closest("tr") as HTMLElement;
      return within(row).getAllByRole("cell")[3]?.querySelector(".ds-badge")?.getAttribute("data-tone");
    };
    expect(await tone("/better")).toBe("good");
    expect(await tone("/worse")).toBe("bad");
  });

  it("compares exit pages: exits, exit rate and its change, where a lower exit rate is good", async () => {
    installFakeApi({
      exit_pages: [
        {
          pathname: "/checkout", sessions: 12, previous_sessions: 8, sessions_change: 4, sessions_growth_percentage: 50, bar_percent: 100,
          previous_bar_percent: 66.67, status: "", exit_rate_percent: 50, previous_exit_rate_percent: 60, exit_rate_change: -10,
        },
      ],
    });
    render(<EdgePagesTable edge="exit" state={state} params={params} comparison={comparison} />);

    const row = (await screen.findByText("/checkout")).closest("tr") as HTMLElement;
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Exit page", "Exits", "Exit rate", "vs previous period"]);
    expect(within(row).getByText("50%")).toBeTruthy();
    expect(within(row).getByText("-10 pp").closest(".ds-badge")?.getAttribute("data-tone")).toBe("good");
    expect(within(row).getByText("+50% (+4)")).toBeTruthy();
  });

  it("asks for no previous period when not comparing, and links See all to the report", async () => {
    const api = installFakeApi({ entry_pages: entryRows });
    render(<EdgePagesTable edge="entry" state={state} params={params} />);

    await screen.findByText("/pricing");
    expect(api.requestsTo("entry_pages")[0]?.has("include_previous_period")).toBe(false);
    expect(api.requestsTo("entry_pages")[0]?.get("limit")).toBe("10");
    expect(screen.getByRole("link", { name: "See all" }).getAttribute("href")).toContain("/reports/entry-pages");
    expect(document.querySelector("span.bar.ghost")).toBeNull();
  });

  it("links See all on the pages after a page in context to the full paths report for it", async () => {
    installFakeApi({ next_pages: [{ pathname: "/signup", sessions: 4, bar_percent: 100, share_percent: 40 }] });
    render(<EdgePagesTable edge="next" state={{ ...state, page: "/pricing" }} params={params} />);

    await screen.findByText("/signup");
    const link = screen.getByRole("link", { name: "See all" });
    expect(link).toHaveProperty("pathname", "/reports/paths");
    expect(link).toHaveProperty("search", "?page=%2Fpricing");
  });

  it("leaves out the See all link on the full report", async () => {
    installFakeApi({ exit_pages: exitRows });
    render(<EdgePagesTable edge="exit" state={state} params={params} detail />);

    await screen.findByText("/checkout");
    expect(screen.queryByRole("link", { name: "See all" })).toBeNull();
  });
});

