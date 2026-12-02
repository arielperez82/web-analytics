// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installFakeApi, removeFakeApi } from "@/test/fake-api";

import { PagePathsReportView } from "./PagePathsReportView";

const search = vi.hoisted(() => ({ value: "domain=a.example&page=%2Fpricing" }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/reports/paths",
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(search.value),
}));

afterEach(() => {
  cleanup();
  removeFakeApi();
  search.value = "domain=a.example&page=%2Fpricing";
});

describe("PagePathsReportView", () => {
  it("names the chosen page and shows the pages before and after it", async () => {
    const api = installFakeApi({
      previous_pages: [{ pathname: "(entry)", sessions: 3, bar_percent: 100, share_percent: 60 }],
      next_pages: [{ pathname: "/signup", sessions: 4, bar_percent: 100, share_percent: 80 }],
    });
    render(<PagePathsReportView />);

    expect(await screen.findByText("/signup")).toBeTruthy();
    expect(await screen.findByText("(entry)")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "/pricing" })).toBeTruthy();
    expect(api.requestsTo("next_pages")[0]?.get("pathname")).toBe("/pricing");
    expect(api.requestsTo("previous_pages")[0]?.get("pathname")).toBe("/pricing");
  });

  it("links back to the Pages report, keeping the settings and the chosen page", async () => {
    installFakeApi({ previous_pages: [], next_pages: [] });
    render(<PagePathsReportView />);

    const link = await screen.findByRole("link", { name: "← Pages" });
    expect(link).toHaveProperty("pathname", "/reports/pages");
    expect(link).toHaveProperty("search", "?domain=a.example&page=%2Fpricing");
  });

  it("asks nothing when no page is chosen", () => {
    search.value = "domain=a.example";
    const api = installFakeApi({ previous_pages: [], next_pages: [] });
    render(<PagePathsReportView />);

    expect(api.requestsTo("next_pages")).toHaveLength(0);
    expect(api.requestsTo("previous_pages")).toHaveLength(0);
    expect(screen.getAllByText(/choose a page/i)).toHaveLength(2);
  });
});
