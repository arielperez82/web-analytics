// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import { type ApiRow, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { CampaignsTable } from "./CampaignsTable";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const state: DashboardState = { range: { days: 7 }, filters: {} };
const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example" };
const comparison = { compare: "previous_period" } as const;

const rows: readonly ApiRow[] = [
  { utm: "google / cpc", source: "google", medium: "cpc", campaign: "", term: "", content: "", sessions: 10, hits: 30, bar_percent: 100 },
  { utm: "(none) / (none)", source: "(none)", medium: "(none)", campaign: "", term: "", content: "", sessions: 4, hits: 5, bar_percent: 40 },
];

const renderTable = (props: Partial<Parameters<typeof CampaignsTable>[0]> = {}, data: readonly ApiRow[] = rows) => {
  const api = installFakeApi({ campaigns: data });
  const onChange = vi.fn();
  render(<CampaignsTable state={state} params={params} onChange={onChange} {...props} />);
  return { api, onChange };
};

describe("CampaignsTable", () => {
  it("asks for source and medium by default, and shows a column for each", async () => {
    const { api } = renderTable();

    await screen.findByText("google");
    expect(api.requestsTo("campaigns")[0]?.get("dimensions")).toBe("source,medium");
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Source", "Medium", "Sessions", "Hits"]);
  });

  it("shows the (none) rows the API returns", async () => {
    renderTable();

    const row = (await screen.findAllByText("(none)"))[0]?.closest("tr");
    expect(within(row as HTMLElement).getAllByText("(none)")).toHaveLength(2);
  });

  it("asks for the dimensions in the dashboard state and shows a column for each", async () => {
    const { api } = renderTable({ state: { ...state, campaignBy: ["campaign", "term"] } });

    await waitFor(() => expect(api.requestsTo("campaigns")).not.toHaveLength(0));
    expect(api.requestsTo("campaigns")[0]?.get("dimensions")).toBe("campaign,term");
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Campaign", "Term", "Sessions", "Hits"]);
  });

  it("sizes each bar from the percentage the API gives", async () => {
    renderTable();

    await screen.findByText("google");
    const widths = Array.from(document.querySelectorAll<HTMLElement>("span.bar")).map((bar) => bar.style.width);
    expect(widths).toEqual(["100%", "40%"]);
  });

  it("asks for the previous period and adds a comparison column when comparing", async () => {
    const { api } = renderTable({ comparison }, [
      { ...rows[0], previous_sessions: 8, previous_bar_percent: 80, sessions_change: 2, sessions_growth_percentage: 25, status: "" },
    ]);

    await screen.findByText("google");
    expect(api.requestsTo("campaigns")[0]?.get("include_previous_period")).toBe("true");
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Source", "Medium", "Sessions", "Hits", "vs previous period"]);
  });

  it("toggles a dimension on and keeps the fixed order", async () => {
    const user = userEvent.setup();
    const { onChange } = renderTable();

    await user.click(await screen.findByRole("button", { name: "Campaign" }));

    expect(onChange).toHaveBeenCalledWith({ ...state, campaignBy: ["source", "medium", "campaign"] });
  });

  it("marks the chosen dimensions as pressed", async () => {
    renderTable();

    await screen.findByText("google");
    const pressed = screen.getAllByRole("button", { pressed: true }).map((button) => button.textContent);
    expect(pressed).toEqual(["Source", "Medium"]);
  });

  it("never lets the last dimension be switched off", async () => {
    const user = userEvent.setup();
    const { onChange } = renderTable({ state: { ...state, campaignBy: ["source"] } });

    await user.click(await screen.findByRole("button", { name: "Source" }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("links to the full report from the overview, and not from the report itself", async () => {
    renderTable();
    expect(await screen.findByRole("link", { name: "See all" })).toHaveProperty("pathname", "/reports/campaigns");
    cleanup();
    renderTable({ detail: true });
    await screen.findByText("google");
    expect(screen.queryByRole("link", { name: "See all" })).toBeNull();
  });

  it("leaves See all off a widget whose full report would not narrow to the same sessions", async () => {
    renderTable({ seeAll: false });

    await screen.findByText("google");
    expect(screen.queryByRole("link", { name: "See all" })).toBeNull();
  });

  it("searches the full report and sends the text to the API", async () => {
    const user = userEvent.setup();
    const { api } = renderTable({ detail: true });

    await user.type(await screen.findByRole("searchbox", { name: "Search campaigns" }), "spring");

    await waitFor(() => expect(api.requestsTo("campaigns").at(-1)?.get("search")).toBe("spring"));
  });

  it("offers no search on the overview", async () => {
    renderTable();

    await screen.findByText("google");
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("shows how each row changed, with the earlier bar ghosted at the API's width", async () => {
    renderTable({ comparison }, [
      { ...rows[0], previous_sessions: 8, previous_bar_percent: 80, sessions_change: 2, sessions_growth_percentage: 25, status: "" },
      { ...rows[1], previous_sessions: 0, previous_bar_percent: 0, sessions_change: 4, sessions_growth_percentage: 100, status: "new" },
    ]);

    await screen.findByText("google");
    const cells = Array.from(document.querySelectorAll("td.change")).map((cell) => cell.textContent);
    expect(cells[0]).toContain("25");
    expect(cells[1]).toContain("New");
    const ghosts = Array.from(document.querySelectorAll<HTMLElement>("span.bar.ghost")).map((bar) => bar.style.width);
    expect(ghosts).toEqual(["80%", "0%"]);
  });

  it("puts the ghost bar and earlier sessions in the first chosen column only", async () => {
    renderTable({ comparison, state: { ...state, campaignBy: ["campaign", "term"] } }, [
      { ...rows[0], campaign: "spring", term: "shoes", previous_sessions: 8, previous_bar_percent: 80, sessions_change: 2, sessions_growth_percentage: 25, status: "" },
    ]);

    const first = (await screen.findByText("spring")).closest("td");
    const second = screen.getByText("shoes").closest("td");
    expect(first?.querySelector("span.bar.ghost")).not.toBeNull();
    expect(first?.textContent).toContain("8 sessions");
    expect(second?.querySelector("span.bar")).toBeNull();
    expect(second?.textContent).not.toContain("sessions");
  });

  it("keeps the dashboard's other settings on the See all link", async () => {
    renderTable({ state: { ...state, domain: "a.example", campaignBy: ["campaign"] } });

    const link = await screen.findByRole("link", { name: "See all" });
    const search = new URLSearchParams((link as HTMLAnchorElement).search);
    expect(search.get("domain")).toBe("a.example");
    expect(search.get("utm")).toBe("campaign");
  });

  it("sends no search until some is typed, and none again once it is cleared", async () => {
    const user = userEvent.setup();
    const { api } = renderTable({ detail: true });
    const box = await screen.findByRole("searchbox", { name: "Search campaigns" });

    expect(api.requestsTo("campaigns")[0]?.has("search")).toBe(false);
    await user.type(box, "sp");
    await waitFor(() => expect(api.requestsTo("campaigns").at(-1)?.get("search")).toBe("sp"));
    await user.clear(box);
    await waitFor(() => expect(api.requestsTo("campaigns").at(-1)?.has("search")).toBe(false));
  });

  it("treats a search of only spaces as no search", async () => {
    const user = userEvent.setup();
    const { api } = renderTable({ detail: true });

    await user.type(await screen.findByRole("searchbox", { name: "Search campaigns" }), "   ");

    await waitFor(() => expect(api.requestsTo("campaigns").length).toBeGreaterThan(0));
    expect(api.requestsTo("campaigns").every((query) => !query.has("search"))).toBe(true);
  });

  it("waits 250 ms after the last keystroke before searching", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { api } = renderTable({ detail: true });
      const searches = () => api.requestsTo("campaigns").filter((query) => query.has("search"));

      await user.type(await screen.findByRole("searchbox", { name: "Search campaigns" }), "spring");
      expect(searches()).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(249);
      expect(searches()).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(1);
      await waitFor(() => expect(searches().map((query) => query.get("search"))).toEqual(["spring"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks only the last chosen dimension as unavailable to switch off", async () => {
    renderTable({ state: { ...state, campaignBy: ["source"] } });
    await screen.findByText("google");

    expect(screen.getByRole("button", { name: "Source" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Medium" }).getAttribute("aria-disabled")).toBeNull();
  });

  it("leaves every dimension available while two or more are chosen", async () => {
    renderTable();
    await screen.findByText("google");

    const disabled = screen.getAllByRole("button").filter((button) => button.getAttribute("aria-disabled") === "true");
    expect(disabled).toHaveLength(0);
  });
});
