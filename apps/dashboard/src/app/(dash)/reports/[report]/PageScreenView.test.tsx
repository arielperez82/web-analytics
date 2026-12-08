// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installFakeApi, removeFakeApi } from "@/test/fake-api";

import { PageScreenView } from "./PageScreenView";

const search = vi.hoisted(() => ({ value: "domain=a.example&location=FR&page=%2Fpricing" }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/reports/paths",
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(search.value),
}));

afterEach(() => {
  cleanup();
  removeFakeApi();
  search.value = "domain=a.example&location=FR&page=%2Fpricing";
});

const headings = () => screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent ?? "");

const PAGE_ENDPOINTS = ["visitor_counts", "engagement", "series", "top_sources", "channels", "campaigns", "top_locations", "top_devices", "web_vitals_current", "paths_to_page", "paths_from_page", "previous_pages", "next_pages"];

describe("PageScreenView", () => {
  it("shows the page's key figures with its exit rate, and its chart", async () => {
    installFakeApi({ engagement: [{ pageviews: 57, exit_rate_percent: 60 }] });
    render(<PageScreenView />);

    const figures = screen.getByRole("group", { name: "Key figures" });
    expect(within(figures).getByRole("button", { name: /^Exit rate/ })).toBeTruthy();
    expect(await within(figures).findByText("60%")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: /^Sessions per/ })).toBeTruthy();
  });

  it("reads from the key figures and chart to the six breakdowns of the sessions that viewed the page, then the paths to and from it and the pages before and after it", () => {
    installFakeApi({});
    render(<PageScreenView />);

    const order = ["Breakdowns of the sessions that viewed this page", "Sources", "Channels", "Campaigns", "Locations", "Devices", "Speed", "Paths", "Paths to this page", "Paths from this page", "Previous pages", "Next pages"];
    const shown = headings();
    expect(shown.indexOf(shown.find((text) => text.startsWith("Sessions per")) ?? "")).toBe(0);
    expect(shown.filter((text) => order.includes(text))).toEqual(order);
  });

  it("has none of the overview's other widgets", () => {
    installFakeApi({});
    render(<PageScreenView />);

    for (const name of ["Pages", "Browsers", "Entry pages", "Exit pages"]) expect(headings()).not.toContain(name);
    expect(headings().filter((text) => text.startsWith("Conversions") || text.startsWith("Paths to conversion"))).toEqual([]);
  });

  it("asks every figure, breakdown and path for the page, keeping the other filters", async () => {
    const api = installFakeApi({});
    render(<PageScreenView />);

    await vi.waitFor(() => PAGE_ENDPOINTS.forEach((endpoint) => expect(api.requestsTo(endpoint)).not.toHaveLength(0)));
    for (const endpoint of PAGE_ENDPOINTS) {
      const query = api.requestsTo(endpoint)[0];
      expect([endpoint, query?.get("page")]).toEqual([endpoint, "/pricing"]);
      expect([endpoint, query?.get("location")]).toEqual([endpoint, "FR"]);
    }
    for (const endpoint of ["paths_to_page", "paths_from_page", "previous_pages", "next_pages"]) {
      expect([endpoint, api.requestsTo(endpoint)[0]?.get("pathname")]).toEqual([endpoint, "/pricing"]);
    }
    expect(api.requestsTo("top_browsers")).toHaveLength(0);
    expect(api.requestsTo("top_pages")).toHaveLength(0);
  });

  it("offers no See all, the full reports not being narrowed to the page", async () => {
    installFakeApi({ top_sources: [{ referrer: "google.com", sessions: 3, hits: 4, bar_percent: 100 }] });
    render(<PageScreenView />);

    await screen.findByText("google.com");
    expect(screen.queryByRole("link", { name: "See all" })).toBeNull();
  });

  it("links back to the Pages report, keeping the settings and filters but not the page", async () => {
    installFakeApi({});
    render(<PageScreenView />);

    const link = await screen.findByRole("link", { name: "← Pages" });
    expect(link).toHaveProperty("pathname", "/reports/pages");
    expect(link).toHaveProperty("search", "?domain=a.example&location=FR");
  });

  it("asks nothing and says to choose a page when none is chosen", () => {
    search.value = "domain=a.example";
    const api = installFakeApi({});
    render(<PageScreenView />);

    expect(screen.getByText(/choose a page/i)).toBeTruthy();
    expect(PAGE_ENDPOINTS.flatMap((endpoint) => api.requestsTo(endpoint))).toHaveLength(0);
    expect(screen.queryByRole("group", { name: "Key figures" })).toBeNull();
  });
});
