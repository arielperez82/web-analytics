// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installFakeApi, removeFakeApi } from "@/test/fake-api";

import { CampaignsReportView } from "./CampaignsReportView";

vi.mock("next/navigation", () => ({
  usePathname: () => "/reports/campaigns",
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams("domain=a.example&utm=source,campaign"),
}));

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const page = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    utm: `u${String(index)}`,
    source: `s${String(index)}`,
    medium: "",
    campaign: `c${String(index)}`,
    term: "",
    content: "",
    sessions: 1,
    hits: 1,
    bar_percent: 10,
  }));

describe("CampaignsReportView", () => {
  it("links back to the overview, keeping the dimension choice, and asks for the dimensions in the URL", async () => {
    const api = installFakeApi({ campaigns: page(2) });
    render(<CampaignsReportView />);

    expect(await screen.findByText("s0")).toBeTruthy();
    expect(screen.getByRole("link", { name: "← Overview" })).toHaveProperty("search", "?domain=a.example&utm=source%2Ccampaign");
    expect(api.requestsTo("campaigns")[0]?.get("dimensions")).toBe("source,campaign");
    expect(api.requestsTo("campaigns")[0]?.get("limit")).toBe("100");
  });

  it("shows more rows a page at a time", async () => {
    const api = installFakeApi({ campaigns: page(100) });
    render(<CampaignsReportView />);

    await userEvent.setup().click(await screen.findByRole("button", { name: "Show more" }));

    expect(api.requestsTo("campaigns").at(-1)?.get("limit")).toBe("200");
  });
});
