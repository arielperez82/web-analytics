// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import { type Report,reportBySlug } from "@/lib/reports";
import { type ApiRow,installFakeApi, removeFakeApi } from "@/test/fake-api";

import { RankedTable } from "./RankedTable";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const state: DashboardState = { range: { days: 7 }, filters: {} };
const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example" };

const report = (slug: string): Report => {
  const found = reportBySlug(slug);
  if (found === undefined) throw new Error(`no report ${slug}`);
  return found;
};

const comparison = { compare: "previous_period" } as const;

const rows: readonly ApiRow[] = [
  { location: "ES", sessions: 10, hits: 30, bar_percent: 100, previous_sessions: 8, previous_bar_percent: 80, sessions_change: 2, sessions_growth_percentage: 25, status: "" },
  { location: "", sessions: 9, hits: 12, bar_percent: 37, previous_sessions: 10, previous_bar_percent: 100, sessions_change: -1, sessions_growth_percentage: -10, status: "" },
  { location: "FR", sessions: 8, hits: 11, bar_percent: 11, previous_sessions: 0, previous_bar_percent: 0, sessions_change: 8, sessions_growth_percentage: 100, status: "new" },
  { location: "DE", sessions: 0, hits: 0, bar_percent: 0, previous_sessions: 3, previous_bar_percent: 30, sessions_change: -3, sessions_growth_percentage: -100, status: "gone" },
];

type Overrides = Partial<Parameters<typeof RankedTable>[0]>;

const renderTable = (overrides: Overrides = {}, data: readonly ApiRow[] = rows) => {
  const api = installFakeApi({ top_locations: data });
  render(
    <RankedTable
      report={report("locations")}
      state={state}
      params={params}
      {...overrides}
    />,
  );
  return api;
};

const rowOf = async (label: string): Promise<HTMLElement> => {
  const text = await screen.findByText(label);
  const element = text.closest<HTMLElement>("tr");
  if (element === null) throw new Error(`no row for ${label}`);
  return element;
};

describe("RankedTable", () => {
  it("titles its columns on the overview as well as on the detail view", async () => {
    renderTable({ comparison: { compare: "previous_period" } });

    await rowOf("ES");
    const titles = screen.getAllByRole("columnheader").map((header) => header.textContent);
    expect(titles).toEqual(["Locations", "Sessions", "Hits", "vs previous period"]);
  });

  it("leaves out the comparison column title when not comparing", async () => {
    renderTable();

    await rowOf("ES");
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Locations", "Sessions", "Hits"]);
  });

  it("marks the change cell so its chip stays small and on one line", async () => {
    renderTable({ comparison: { compare: "previous_period" } });

    const cells = (await rowOf("ES")).querySelectorAll("td");
    expect(cells[3]?.classList.contains("change")).toBe(true);
  });

  it("sizes each bar from the percentage the API gives, not from the sessions", async () => {
    renderTable();

    await rowOf("ES");
    const widths = Array.from(document.querySelectorAll<HTMLElement>("span.bar")).map((bar) => bar.style.width);
    expect(widths).toEqual(["100%", "37%", "11%", "0%"]);
  });

  it("keeps the order the API ranked the rows in", async () => {
    renderTable();

    await rowOf("ES");
    const labels = Array.from(document.querySelectorAll("td.label")).map((cell) => cell.textContent);
    expect(labels).toEqual(["ES", "(direct)", "FR", "DE"]);
  });

  it("shows sessions and hits as the API returned them", async () => {
    renderTable();

    const es = within(await rowOf("ES"));
    expect(es.getByText("10")).toBeTruthy();
    expect(es.getByText("30")).toBeTruthy();
  });

  it("labels an empty value as direct", async () => {
    renderTable();

    expect(await screen.findByText("(direct)")).toBeTruthy();
  });

  it("shows no comparison, on the overview or the detail view, when compare is off", async () => {
    const overview = renderTable();
    await rowOf("ES");
    expect(overview.requestsTo("top_locations")[0]?.get("include_previous_period")).toBeNull();
    cleanup();
    removeFakeApi();

    const detail = renderTable({ detail: true });
    await rowOf("ES");
    expect(detail.requestsTo("top_locations")[0]?.get("include_previous_period")).toBeNull();
    expect(screen.queryByText("vs previous")).toBeNull();
  });

  it("asks for the comparison it is given, on the overview too", async () => {
    const api = renderTable({ comparison });

    await rowOf("ES");
    const query = api.requestsTo("top_locations")[0];
    expect(query?.get("include_previous_period")).toBe("true");
    expect(query?.get("compare")).toBe("previous_period");
    expect(query?.has("compare_from")).toBe(false);
    expect(query?.has("compare_from_at")).toBe(false);
  });

  it("names the same period last week by its choice, never by dates", async () => {
    const api = renderTable({ comparison: { compare: "previous_week" } });

    await rowOf("ES");
    const query = api.requestsTo("top_locations")[0];
    expect(query?.get("compare")).toBe("previous_week");
    expect(query?.has("compare_to")).toBe(false);
  });

  it("compares channels like every other breakdown", async () => {
    const api = installFakeApi({ channels: [{ channel: "Organic", sessions: 5, hits: 6, bar_percent: 100 }] });
    render(<RankedTable report={report("channels")} state={state} params={params} comparison={comparison} />);

    await screen.findByText("Organic");
    expect(api.requestsTo("channels")[0]?.get("include_previous_period")).toBe("true");
  });

  it("shows each row's change as the API computed it, in the KPI style", async () => {
    renderTable({ comparison });

    expect(within(await rowOf("ES")).getByText("+25% (+2)")).toBeTruthy();
    expect(within(await rowOf("(direct)")).getByText("-10% (-1)")).toBeTruthy();
  });

  it("says New for a row that only the current period has", async () => {
    renderTable({ comparison });

    expect(within(await rowOf("FR")).getByText("New")).toBeTruthy();
  });

  it("lists a gone row last, with what it had", async () => {
    renderTable({ comparison });

    const gone = within(await rowOf("DE"));
    expect(gone.getByText("Gone (was 3)")).toBeTruthy();
    const labels = Array.from(document.querySelectorAll("td.label")).map((cell) => cell.textContent);
    expect(labels.at(-1)).toContain("DE");
  });

  it("draws the previous period as a ghost bar the screen reader skips, and says its value in words", async () => {
    renderTable({ comparison });

    const es = await rowOf("ES");
    const ghost = es.querySelector<HTMLElement>("span.bar.ghost");
    expect(ghost?.style.width).toBe("80%");
    expect(ghost?.getAttribute("aria-hidden")).toBe("true");
    expect(within(es).getByText("Previous period: 8 sessions")).toBeTruthy();
  });

  it.each([
  ["previous_period", "previous period", "Previous period"],
  ["previous_week", "previous week", "Previous week"],
  ["previous_month", "previous month", "Previous month"],
  ["previous_year", "previous year", "Previous year"],
] as const)("names the chosen comparison %s in the header and the spoken figures", async (compare, words, title) => {
    renderTable({ comparison: { compare }, detail: true });

    const es = await rowOf("ES");
    expect(screen.getByRole("columnheader", { name: `vs ${words}` })).toBeTruthy();
    expect(within(es).getByText(`${title}: 8 sessions`)).toBeTruthy();
    expect(within(es).getByText(`vs ${words}`).className).toContain("ds-sr");
  });

  it("names the row before it says what the previous period had", async () => {
    renderTable({ comparison });

    const cell = (await rowOf("ES")).querySelector("td.label");
    expect(cell?.textContent).toBe("ESPrevious period: 8 sessions");
  });

  it("keeps the start and the end of a long label visible, and the whole of it for assistive tech and on hover", async () => {
    const path = "/docs/guides/getting-started/installation/troubleshooting";
    renderTable({}, [{ location: path, sessions: 4, hits: 5, bar_percent: 100 }]);

    const full = await screen.findByText(path);
    const text = full.closest<HTMLElement>("span.text");
    expect(text?.getAttribute("title")).toBe(path);
    expect(full.className).toContain("ds-sr");
    const visible = Array.from(text?.querySelectorAll("[aria-hidden=true]") ?? []);
    expect(visible.map((part) => part.textContent).join("")).toBe(path);
    expect(visible.length).toBe(2);
    expect(screen.getAllByText(path)).toHaveLength(1);
  });

  it("leaves a short label untouched: no title, no second copy for assistive tech", async () => {
    renderTable();

    const text = (await screen.findByText("ES")).closest<HTMLElement>("span.text");
    expect(text?.hasAttribute("title")).toBe(false);
    expect(text?.querySelector("[aria-hidden=true], .ds-sr")).toBeNull();
    expect(screen.getAllByText("ES")).toHaveLength(1);
  });

  it("draws no ghost bar without a comparison", async () => {
    renderTable();

    await rowOf("ES");
    expect(document.querySelector("span.bar.ghost")).toBeNull();
  });

  it("sends the limit and the range it was given", async () => {
    const api = renderTable({ limit: 3 });

    await rowOf("ES");
    const query = api.requestsTo("top_locations")[0];
    expect(query?.get("limit")).toBe("3");
    expect(query?.get("date_from")).toBe("2026-11-10");
  });

  it("leaves filtering to the filter menu: no hint, rows are not clickable", async () => {
    renderTable({ state: { ...state, filters: { location: "FR" } } });

    const row = await rowOf("FR");
    expect(screen.queryByText("Click a row to filter")).toBeNull();
    expect(row.style.cursor).toBe("");
    expect(row.className).toBe("");
  });

  it("offers Show more only when the page is full", async () => {
    const onMore = () => undefined;
    renderTable({ limit: 3, onMore });
    await rowOf("ES");
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
    cleanup();
    removeFakeApi();

    renderTable({ limit: 5, onMore });
    await rowOf("ES");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Show more" })).toBeNull());
  });

  it("offers See all at the bottom of an overview widget, keeping the filters", async () => {
    renderTable({ state: { ...state, filters: { device: "mobile-ios" } } });

    await rowOf("ES");
    const link = screen.getByRole("link", { name: "See all" });
    expect(link.getAttribute("href")).toContain("/reports/locations");
    expect(link.getAttribute("href")).toContain("device=mobile-ios");
  });

  it("titles the widget with its plain name", async () => {
    renderTable();

    expect(await screen.findByRole("heading", { name: "Locations" })).toBeTruthy();
  });

  it("leaves See all off a widget whose full report would not narrow to the same sessions", async () => {
    renderTable({ seeAll: false });

    await rowOf("ES");
    expect(screen.queryByRole("link", { name: "See all" })).toBeNull();
  });

  it("leaves See all off the detail view", async () => {
    renderTable({ detail: true });

    await rowOf("ES");
    expect(screen.queryByRole("link", { name: "See all" })).toBeNull();
  });

  it("asks for more when Show more is clicked", async () => {
    let asked = 0;
    renderTable({ limit: 3, onMore: () => (asked += 1) });
    const user = userEvent.setup();

    await rowOf("ES");
    await user.click(screen.getByRole("button", { name: "Show more" }));

    expect(asked).toBe(1);
  });

  describe("page names on the Pages report", () => {
    const pages: readonly ApiRow[] = [{ pathname: "/pricing", sessions: 10, hits: 30, bar_percent: 100 }];
    const renderPages = (overrides: Overrides = {}) => {
      installFakeApi({ top_pages: pages });
      render(<RankedTable report={report("pages")} state={{ ...state, domain: "a.example" }} params={params} {...overrides} />);
    };

    it("open the page's own screen from the full report, keeping the settings and filters", async () => {
      renderPages({ detail: true, state: { ...state, domain: "a.example", filters: { location: "FR" } } });

      const link = await screen.findByRole("link", { name: "/pricing" });
      expect(link).toHaveProperty("pathname", "/reports/paths");
      expect(new URLSearchParams(String(link.getAttribute("href")).split("?")[1]).get("page")).toBe("/pricing");
      expect(new URLSearchParams(String(link.getAttribute("href")).split("?")[1]).get("location")).toBe("FR");
    });

    it("open the page's own screen from the overview card too", async () => {
      renderPages();

      const link = await screen.findByRole("link", { name: "/pricing" });
      expect(link).toHaveProperty("pathname", "/reports/paths");
      expect(link).toHaveProperty("search", "?domain=a.example&page=%2Fpricing");
    });

    it("stay plain text in the other reports", async () => {
      renderTable({ detail: true });

      await rowOf("ES");
      expect(screen.queryByRole("link", { name: "ES" })).toBeNull();
    });
  });
});

