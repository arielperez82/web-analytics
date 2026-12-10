// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { type ApiRow, failOnce, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { SpeedInsights } from "./SpeedInsights";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const params = { date_from: "2026-11-10", date_to: "2026-11-16", days: "7", domain: "a.example", tz: "Asia/Tokyo" };

const score = (form_factor: string, value: number | null, band: string | null, extra: ApiRow = {}): ApiRow => ({
  form_factor,
  score: value,
  band,
  previous_score: null,
  score_change: null,
  weight_covered: 100,
  missing_metrics: [],
  measurements: 120,
  ...extra,
});

const scores: readonly ApiRow[] = [
  score("all", 72, "needs_improvement"),
  score("desktop", 91, "good"),
  score("mobile", 41, "poor"),
];

const metric = (form_factor: string, metric_name: string, p75: number, extra: ApiRow = {}): ApiRow => ({
  form_factor,
  metric_name,
  weight: 25,
  units: "ms",
  measurements: 80,
  p75,
  score: 80,
  band: "needs_improvement",
  good_percent: 60,
  needs_improvement_percent: 30,
  poor_percent: 10,
  previous_p75: null,
  p75_change: null,
  p75_change_percent: null,
  previous_score: null,
  score_change: null,
  ...extra,
});

const metrics: readonly ApiRow[] = [
  metric("all", "TTFB", 400, { weight: 10, score: 95, band: "good" }),
  metric("all", "LCP", 2100.5),
  metric("desktop", "LCP", 1900),
  metric("mobile", "LCP", 3200, { score: 55 }),
];

const days: readonly ApiRow[] = [
  { label: "2026-11-10", score: 70, band: "needs_improvement", weight_covered: 100, missing_metrics: [], measurements: 10 },
  { label: "2026-11-11", score: null, band: null, weight_covered: 25, missing_metrics: ["INP"], measurements: 4 },
  { label: "2026-11-12", score: 74, band: "needs_improvement", weight_covered: 100, missing_metrics: [], measurements: 12 },
];

const breakdown = (dimension: string, label: string, value: number | null = 33): ApiRow => ({
  label: `${label} (${dimension})`,
  score: value,
  band: value === null ? null : "poor",
  weight_covered: value === null ? 25 : 100,
  missing_metrics: [],
  measurements: 42,
});

const install = (overrides: Record<string, readonly ApiRow[] | ((query: URLSearchParams) => readonly ApiRow[])> = {}) =>
  installFakeApi({
    web_vitals_score: scores,
    web_vitals_score_metrics: metrics,
    web_vitals_score_series: days,
    web_vitals_score_breakdown: (query) => [breakdown(query.get("dimension") ?? "", "worst")],
    ...overrides,
  });

const renderPage = (
  pageParams: Record<string, string> = params,
  overrides: Parameters<typeof install>[0] = {},
  comparison?: Parameters<typeof SpeedInsights>[0]["comparison"],
) => {
  const api = install(overrides);
  render(<SpeedInsights params={pageParams} comparison={comparison} />);
  return api;
};

const panel = async (title: string): Promise<HTMLElement> => {
  const heading = await screen.findByRole("heading", { name: title });
  const section = heading.closest<HTMLElement>("section");
  if (section === null) throw new Error(`no panel ${title}`);
  return section;
};

const ENDPOINTS = ["web_vitals_score", "web_vitals_score_metrics", "web_vitals_score_series", "web_vitals_score_breakdown"];

const settled = (api: ReturnType<typeof install>) =>
  waitFor(() => {
    for (const endpoint of ENDPOINTS) expect(api.requestsTo(endpoint).length).toBeGreaterThan(0);
    expect(api.requestsTo("web_vitals_score_breakdown")).toHaveLength(5);
  });

describe("SpeedInsights", () => {
  describe("what it asks for", () => {
    it.each(ENDPOINTS)("asks %s for the dates of the range, the domain and the zone, not a number of days", async (endpoint) => {
      const api = renderPage();

      await settled(api);
      const query = api.requestsTo(endpoint)[0];
      expect(query?.get("date_from")).toBe("2026-11-10");
      expect(query?.get("date_to")).toBe("2026-11-16");
      expect(query?.get("domain")).toBe("a.example");
      expect(query?.get("tz")).toBe("Asia/Tokyo");
      expect(query?.has("days")).toBe(false);
    });

    it.each(ENDPOINTS)("asks %s for the same visitor filters, tenant and exact start as the rest of the dashboard", async (endpoint) => {
      const api = renderPage({
        ...params,
        location: "ES",
        device: "mobile-ios",
        browser: "safari",
        source: "google.com",
        channel: "Organic Search",
        campaign: "spring",
        include_bots: "1",
        page: "/pricing",
        tenant_id: "acme",
        from_at: "2026-11-15T16:00:00Z",
      });

      await settled(api);
      const query = api.requestsTo(endpoint)[0];
      for (const [key, value] of Object.entries({
        location: "ES",
        device: "mobile-ios",
        browser: "safari",
        source: "google.com",
        channel: "Organic Search",
        campaign: "spring",
        include_bots: "1",
        page: "/pricing",
        tenant_id: "acme",
        from_at: "2026-11-15T16:00:00Z",
      }))
        expect(query?.get(key)).toBe(value);
    });

    it("asks the score and its metrics to be compared, and nothing else", async () => {
      const api = renderPage(params, {}, { compare: "previous_week" });

      await settled(api);
      for (const endpoint of ["web_vitals_score", "web_vitals_score_metrics"]) {
        const query = api.requestsTo(endpoint)[0];
        expect(query?.get("include_previous_period")).toBe("true");
        expect(query?.get("compare")).toBe("previous_week");
      }
      for (const endpoint of ["web_vitals_score_series", "web_vitals_score_breakdown"]) {
        const query = api.requestsTo(endpoint)[0];
        expect(query?.has("include_previous_period")).toBe(false);
        expect(query?.has("compare")).toBe(false);
      }
    });

    it("asks for no comparison when none is chosen", async () => {
      const api = renderPage();

      await settled(api);
      expect(api.requestsTo("web_vitals_score")[0]?.has("compare")).toBe(false);
    });

    it("asks for the score by each dimension, worst first and with the fewest measurements a metric needs", async () => {
      const api = renderPage();

      await settled(api);
      const queries = api.requestsTo("web_vitals_score_breakdown");
      expect(queries.map((query) => query.get("dimension"))).toEqual(["route", "page", "device", "browser", "country"]);
      for (const query of queries) {
        expect(query.get("min_measurements")).toBe("3");
        expect(query.get("limit")).toBe("10");
        expect(query.has("sort_order")).toBe(false);
      }
    });

    it("asks for the score by day over several days and by hour over one", async () => {
      const several = renderPage();
      await settled(several);
      expect(several.requestsTo("web_vitals_score_series")[0]?.get("grain")).toBe("day");
      cleanup();
      removeFakeApi();

      const one = renderPage({ ...params, date_from: "2026-11-10", date_to: "2026-11-10" });
      await settled(one);
      expect(one.requestsTo("web_vitals_score_series")[0]?.get("grain")).toBe("hour");
    });
  });

  describe("the real experience score", () => {
    it("shows the score of all visitors, of mobile and of desktop visitors, each with its band", async () => {
      renderPage();

      const section = within(await panel("Real experience score"));
      const figure = async (label: string) =>
        (await section.findByText(label, { selector: "span" })).closest(".card")?.querySelector("strong");
      expect((await figure("All visitors"))?.textContent).toContain("72");
      expect((await figure("All visitors"))?.getAttribute("data-tone")).toBe("warn");
      expect((await figure("Mobile"))?.textContent).toContain("41");
      expect((await figure("Mobile"))?.getAttribute("data-tone")).toBe("bad");
      expect((await figure("Desktop"))?.textContent).toContain("91");
      expect((await figure("Desktop"))?.getAttribute("data-tone")).toBe("good");
    });

    it("shows a dash for a device class the API has no row for", async () => {
      renderPage(params, { web_vitals_score: [score("all", 72, "needs_improvement")] });

      const card = (await within(await panel("Real experience score")).findByText("Mobile", { selector: "span" })).closest(".card");
      expect(card?.querySelector("strong")?.textContent).toBe("—");
    });

    it("shows the change in points against the period before", async () => {
      renderPage(params, { web_vitals_score: [score("all", 72, "needs_improvement", { previous_score: 68, score_change: 4 })] }, { compare: "previous_period" });

      const badge = (await within(await panel("Real experience score")).findByText("+4")).closest(".ds-badge");
      expect(badge?.getAttribute("data-tone")).toBe("good");
    });

    it("draws the score of each day as the API gave it, naming the days", async () => {
      renderPage();

      const chart = await screen.findByRole("group", { name: "Real experience score chart" });
      await waitFor(() => expect(chart.querySelector('path[data-line="current"]')).not.toBeNull());
      const points = Array.from(chart.querySelectorAll("button.col")).map((button) => button.getAttribute("aria-label"));
      expect(points).toEqual(["2026-11-10: 70", "2026-11-11: no data", "2026-11-12: 74"]);
    });

    it("titles the trend by its grain", async () => {
      renderPage();

      expect(await screen.findByRole("heading", { name: "Real experience score per day" })).toBeTruthy();
    });
  });

  describe("Core Web Vitals", () => {
    it("shows each vital's p75 as the API returned it, in the vitals order, with its score and weight", async () => {
      renderPage();

      const section = await panel("Core Web Vitals");
      await within(section).findByText("LCP p75");
      const labels = Array.from(section.querySelectorAll(".card>span:first-child")).map((span) => span.textContent);
      expect(labels).toEqual(["LCP p75", "TTFB p75"]);
      expect(within(section).getByText("2,100.5")).toBeTruthy();
      expect(within(section).getByText("Score 80")).toBeTruthy();
      expect(within(section).getAllByText("Weight 25%")).toHaveLength(1);
      expect(within(section).getByText("Weight 10%")).toBeTruthy();
    });

    it("tones each vital's score by its band, with the band written out", async () => {
      renderPage();

      const lcp = (await within(await panel("Core Web Vitals")).findByText("Score 80")).closest(".ds-badge");
      expect(lcp?.getAttribute("data-tone")).toBe("warn");
      expect(lcp?.textContent).toContain("needs improvement");
    });

    it("draws the split into good, needs improvement and poor from the API's percentages", async () => {
      renderPage();

      const section = await panel("Core Web Vitals");
      const split = await within(section).findAllByRole("img", { name: /Good 60%/ });
      expect(split[0]?.getAttribute("aria-label")).toBe("Good 60%, needs improvement 30%, poor 10%");
      expect(Array.from(split[0]?.children ?? []).map((part) => (part as HTMLElement).style.width)).toEqual(["60%", "30%", "10%"]);
    });

    it("shows a vital that got faster as a good change, and the earlier p75", async () => {
      renderPage(
        params,
        { web_vitals_score_metrics: [metric("all", "LCP", 2100, { previous_p75: 2300, p75_change: -200, p75_change_percent: -8.7 })] },
        { compare: "previous_period" },
      );

      const badge = (await within(await panel("Core Web Vitals")).findByText("-8.7% (-200)")).closest(".ds-badge");
      expect(badge?.getAttribute("data-tone")).toBe("good");
      expect(screen.getByText("was 2,300 ms")).toBeTruthy();
    });

    it("says so when a vital was not measured in the chosen period", async () => {
      renderPage(params, { web_vitals_score_metrics: [metric("all", "LCP", 2100)] }, { compare: "previous_period" });

      expect(await within(await panel("Core Web Vitals")).findByText("No earlier data")).toBeTruthy();
    });

    it("shows the score's change of a vital in points", async () => {
      renderPage(
        params,
        { web_vitals_score_metrics: [metric("all", "LCP", 2100, { previous_score: 70, score_change: 10 })] },
        { compare: "previous_period" },
      );

      const badge = (await within(await panel("Core Web Vitals")).findByText("+10")).closest(".ds-badge");
      expect(badge?.getAttribute("data-tone")).toBe("good");
    });
  });

  describe("mobile and desktop", () => {
    it("sets each vital's p75 and score for mobile beside desktop, as the API gave them", async () => {
      renderPage();

      const table = within(await panel("Mobile and desktop"));
      const row = (await table.findByText("LCP")).closest("tr");
      expect(Array.from(row?.querySelectorAll("td") ?? []).map((cell) => cell.textContent)).toEqual([
        "LCP",
        "3,200 ms",
        "55",
        "1,900 ms",
        "80",
      ]);
    });

    it("leaves a dash where a device class did not measure the vital", async () => {
      renderPage();

      const row = (await within(await panel("Mobile and desktop")).findByText("TTFB")).closest("tr");
      expect(Array.from(row?.querySelectorAll("td") ?? []).map((cell) => cell.textContent)).toEqual(["TTFB", "—", "—", "—", "—"]);
    });
  });

  describe("the score by route, page, device, browser and country", () => {
    it.each([
      ["Routes, worst first", "route"],
      ["Pages, worst first", "page"],
      ["Devices, worst first", "device"],
      ["Browsers, worst first", "browser"],
      ["Countries, worst first", "country"],
    ])("lists %s from the API in its order, with score and measurements", async (title, dimension) => {
      renderPage();

      const section = within(await panel(title));
      const row = (await section.findByText(`worst (${dimension})`)).closest("tr");
      expect(Array.from(row?.querySelectorAll("td") ?? []).map((cell) => cell.textContent)).toEqual([`worst (${dimension})`, "33poor", "42"]);
    });

    it("names the cut-off under each list", async () => {
      renderPage();

      const section = await panel("Routes, worst first");
      expect(await within(section).findByText(/at least 3 measurements/)).toBeTruthy();
    });

    it("shows a dash, and why, for a row without a score", async () => {
      renderPage(params, { web_vitals_score_breakdown: [breakdown("route", "thin", null)] });

      const row = (await within(await panel("Routes, worst first")).findByText("thin (route)")).closest("tr");
      expect(row?.querySelector("td:nth-child(2)")?.textContent).toBe("—Too few metrics measured");
    });

    it("tones each score by its band", async () => {
      renderPage();

      const badge = (await within(await panel("Routes, worst first")).findByText("33")).closest(".ds-badge");
      expect(badge?.getAttribute("data-tone")).toBe("bad");
    });

    it("says there is nothing to list when the API lists nothing", async () => {
      renderPage(params, { web_vitals_score_breakdown: [] });

      expect(await within(await panel("Routes, worst first")).findAllByText(/No data for this range/)).toHaveLength(1);
    });
  });

  it("retries only the panel that failed, and brings its rows back", async () => {
    const api = install();
    failOnce("web_vitals_score_breakdown", (query) => query.get("dimension") === "route");
    render(<SpeedInsights params={params} />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("warehouse down");
    await waitFor(() => expect(api.requestsTo("web_vitals_score_breakdown").length).toBeGreaterThanOrEqual(4));

    await userEvent.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("worst (route)")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.requestsTo("web_vitals_score")).toHaveLength(1);
  });
});
