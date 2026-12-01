// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installFakeApi, removeFakeApi } from "@/test/fake-api";

import { EdgePagesReportView } from "./EdgePagesReportView";

vi.mock("next/navigation", () => ({
  usePathname: () => "/reports/entry-pages",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("range=7d&utm=source"),
}));

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const page = (count: number, offset = 0) =>
  Array.from({ length: count }, (_, index) => ({ pathname: `/p${String(offset + index)}`, sessions: 1, bar_percent: 100, exit_rate_percent: 10 }));

describe("EdgePagesReportView", () => {
  it("shows a hundred exit pages at first, a back link that keeps the settings, and asks for a hundred more", async () => {
    const api = installFakeApi({ exit_pages: (query) => page(100, Number(query.get("limit")) > 100 ? 0 : 0) });
    render(<EdgePagesReportView edge="exit" />);

    await screen.findByText("/p0");
    expect(api.requestsTo("exit_pages")[0]?.get("limit")).toBe("100");
    expect(screen.getByRole("link", { name: /Overview/ }).getAttribute("href")).toContain("utm=source");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(api.requestsTo("exit_pages").map((query) => query.get("limit"))).toContain("200");
  });

  it("stops offering more at a thousand rows", async () => {
    installFakeApi({ entry_pages: (query) => page(Number(query.get("limit"))) });
    render(<EdgePagesReportView edge="entry" />);

    await screen.findByText("/p0");
    for (let step = 0; step < 9; step += 1) await userEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByText("/p999");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
