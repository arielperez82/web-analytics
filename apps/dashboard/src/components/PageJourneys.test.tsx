// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type ApiRow, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { PageJourneys } from "./PageJourneys";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example", page: "/pricing" };
const comparison = { compare: "previous_period" } as const;

const toRows: readonly ApiRow[] = [
  { steps: ["(entry)", "/home", "/docs"], sessions: 40, share_percent: 50, bar_percent: 100 },
  { steps: ["/blog", "/docs", "/home"], sessions: 10, share_percent: 12.5, bar_percent: 25 },
];

const fromRows: readonly ApiRow[] = [
  { steps: ["/signup", "(exit)"], sessions: 30, share_percent: 60, bar_percent: 100 },
  { steps: ["/docs", "/blog", "/home"], sessions: 5, share_percent: 10, bar_percent: 17 },
];

const itemsOf = async (name: string) => {
  const list = await screen.findByRole("list", { name });
  return [...list.children].filter((child): child is HTMLElement => child instanceof HTMLElement);
};

const stepsOf = (item: HTMLElement | undefined) => {
  if (item === undefined) throw new Error("there is no such path in the list");
  return within(within(item).getByRole("list", { name: "Steps" }))
    .getAllByRole("listitem")
    .map((step) => step.getAttribute("aria-label") ?? step.textContent);
};

describe("PageJourneys", () => {
  it("asks for the paths to the page three pages deep and shows each ending at this page, with the API's figures", async () => {
    const api = installFakeApi({ paths_to_page: toRows });
    render(<PageJourneys direction="to" page="/pricing" params={params} />);

    expect(screen.getByRole("heading", { name: "Paths to this page" })).toBeTruthy();
    const [first, second] = await itemsOf("Paths to this page");
    expect(stepsOf(first)).toEqual(["Entry", "/home", "/docs", "This page"]);
    expect(stepsOf(second)).toEqual(["Earlier pages", "/blog", "/docs", "/home", "This page"]);
    expect(first?.textContent).toContain("40");
    expect(first?.textContent).toContain("50%");
    expect(second?.querySelector<HTMLElement>("[data-bar]")?.style.width).toBe("25%");
    const query = api.requestsTo("paths_to_page")[0];
    expect(query?.get("pathname")).toBe("/pricing");
    expect(query?.get("page")).toBe("/pricing");
    expect(query?.get("depth")).toBe("3");
    expect(query?.get("limit")).toBe("10");
    expect(query?.get("include_previous_period")).toBeNull();
  });

  it("shows each path from the page starting at this page, ending in Exit where the session ended there", async () => {
    const api = installFakeApi({ paths_from_page: fromRows });
    render(<PageJourneys direction="from" page="/pricing" params={params} />);

    expect(screen.getByRole("heading", { name: "Paths from this page" })).toBeTruthy();
    const [first, second] = await itemsOf("Paths from this page");
    expect(stepsOf(first)).toEqual(["This page", "/signup", "Exit"]);
    expect(stepsOf(second)).toEqual(["This page", "/docs", "/blog", "/home", "Later pages"]);
    expect(api.requestsTo("paths_from_page")[0]?.get("pathname")).toBe("/pricing");
  });

  it("follows as many pages as the viewer picks", async () => {
    const api = installFakeApi({ paths_from_page: fromRows });
    render(<PageJourneys direction="from" page="/pricing" params={params} />);
    await itemsOf("Paths from this page");

    fireEvent.click(within(screen.getByRole("group", { name: "Pages after this page" })).getByRole("button", { name: "5" }));

    await vi.waitFor(() => expect(api.requestsTo("paths_from_page").at(-1)?.get("depth")).toBe("5"));
  });

  it("compares each path's share in points and says which paths are new or gone", async () => {
    const api = installFakeApi({
      paths_to_page: [
        { ...toRows[0], previous_sessions: 30, share_change: -10, status: "" },
        { ...toRows[1], previous_sessions: 0, share_change: null, status: "new" },
        { steps: ["(entry)", "/old"], sessions: 0, share_percent: null, bar_percent: 0, previous_sessions: 20, share_change: null, status: "gone" },
      ],
    });
    render(<PageJourneys direction="to" page="/pricing" params={params} comparison={comparison} />);

    const [first, second, third] = await itemsOf("Paths to this page");
    expect(first?.textContent).toContain("-10 pp");
    expect(second?.textContent).toContain("New");
    expect(third?.textContent).toContain("Gone (was 20)");
    const query = api.requestsTo("paths_to_page")[0];
    expect(query?.get("include_previous_period")).toBe("true");
    expect(query?.get("compare")).toBe("previous_period");
  });

  it("offers more paths once a full page has come back, asking for a larger page", async () => {
    const many: readonly ApiRow[] = Array.from({ length: 10 }, (_, index) => ({
      steps: ["(entry)", `/p${String(index)}`],
      sessions: 1,
      share_percent: 10,
      bar_percent: 100,
    }));
    const api = installFakeApi({ paths_to_page: many });
    render(<PageJourneys direction="to" page="/pricing" params={params} />);
    expect(await itemsOf("Paths to this page")).toHaveLength(10);

    fireEvent.click(screen.getByRole("button", { name: "Show more" }));

    await vi.waitFor(() => expect(api.requestsTo("paths_to_page").at(-1)?.get("limit")).toBe("20"));
  });

  it("offers no more paths when fewer than a page came back", async () => {
    installFakeApi({ paths_to_page: toRows });
    render(<PageJourneys direction="to" page="/pricing" params={params} />);
    await itemsOf("Paths to this page");

    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
