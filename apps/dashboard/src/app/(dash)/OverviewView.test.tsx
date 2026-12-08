// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Goal } from "@/lib/goals";
import { installFakeApi, removeFakeApi } from "@/test/fake-api";

import { OverviewView } from "./OverviewView";

const url = vi.hoisted(() => ({ search: "domain=a.example" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(url.search),
}));

afterEach(() => {
  cleanup();
  removeFakeApi();
  url.search = "domain=a.example";
});

const sections = () => screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent ?? "");

const goals: readonly Goal[] = [{ name: "Signup", path: "/thanks" }];

describe("OverviewView", () => {
  describe("with a page in context", () => {
    it("names the page above the key figures and says what they count", () => {
      url.search = "domain=a.example&page=%2Fpricing";
      installFakeApi({});
      render(<OverviewView goals={[]} goalErrors={[]} />);

      const heading = screen.getByRole("heading", { level: 2, name: "Page /pricing" });
      expect(heading.compareDocumentPosition(screen.getByRole("group", { name: "Key figures" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.getByText(/views of this page and the sessions that viewed it/)).toBeTruthy();
    });

    it("shows where its sessions came from and went next, after the chart and before the breakdowns", () => {
      url.search = "domain=a.example&page=%2Fpricing";
      installFakeApi({});
      render(<OverviewView goals={goals} goalErrors={[]} />);

      const panels = sections();
      expect(panels.slice(panels.indexOf("Paths through this page"), panels.indexOf("Paths through this page") + 3)).toEqual([
        "Paths through this page",
        "Previous pages",
        "Next pages",
      ]);
      expect(panels.indexOf("Paths through this page")).toBeLessThan(panels.findIndex((text) => text.startsWith("Conversions")));
    });

    it("says the breakdowns are of the sessions that viewed the page", () => {
      url.search = "domain=a.example&page=%2Fpricing";
      installFakeApi({});
      render(<OverviewView goals={[]} goalErrors={[]} />);

      expect(sections()).toContain("Breakdowns of the sessions that viewed /pricing");
    });
  });

  it("has no page heading or paths without a page in context", () => {
    installFakeApi({});
    render(<OverviewView goals={[]} goalErrors={[]} />);

    expect(sections().filter((text) => text.startsWith("Page ") || text.startsWith("Paths"))).toEqual([]);
    expect(sections()).toContain("Breakdowns");
  });

  it("places conversions directly under the chart, before the breakdowns", () => {
    installFakeApi({});
    render(<OverviewView goals={goals} goalErrors={[]} />);

    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent ?? "");
    const conversions = headings.findIndex((text) => text.startsWith("Conversions"));
    const breakdowns = headings.findIndex((text) => text.startsWith("Breakdowns"));

    expect(conversions).toBeGreaterThanOrEqual(0);
    expect(conversions).toBeLessThan(breakdowns);
  });

  it("puts Speed last, after every breakdown", () => {
    installFakeApi({});
    render(<OverviewView goals={[]} goalErrors={[]} />);

    const panels = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent ?? "");

    expect(panels.at(-1)).toBe("Speed");
    expect(panels.slice(panels.indexOf("Pages"), -1)).toEqual(["Pages", "Entry pages", "Exit pages", "Sources", "Channels", "Campaigns", "Locations", "Devices", "Browsers"].filter((name) => panels.includes(name)));
  });

  it("places Entry pages and Exit pages directly after Pages", () => {
    installFakeApi({});
    render(<OverviewView goals={[]} goalErrors={[]} />);

    const panels = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent ?? "");

    expect(panels.slice(panels.indexOf("Pages"), panels.indexOf("Pages") + 3)).toEqual(["Pages", "Entry pages", "Exit pages"]);
  });

  it("places Campaigns directly after Channels", () => {
    installFakeApi({});
    render(<OverviewView goals={[]} goalErrors={[]} />);

    const panels = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent ?? "");

    expect(panels[panels.indexOf("Channels") + 1]).toBe("Campaigns");
  });

  it("renders one panel per goal when the same path has different denominators, with no duplicate keys", () => {
    installFakeApi({});
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <OverviewView
        goals={[
          { name: "Booked per session", path: "/book" },
          { name: "Booked per visitor", path: "/book", denominator: "visitor" },
          { name: "Booked count", path: "/book", denominator: "none" },
        ]}
        goalErrors={[]}
      />,
    );

    const titles = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent ?? "")
      .filter((text) => text.includes("/book"));
    expect(titles).toEqual(["Booked per session · /book", "Booked per visitor · /book", "Booked count · /book"]);
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    errors.mockRestore();
  });
});
