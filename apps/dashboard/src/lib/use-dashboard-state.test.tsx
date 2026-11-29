// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { type ReactNode, useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardState } from "./dashboard-state";
import { fakeUrlSearch } from "./fake-url-search";
import { lateRouter } from "./late-router";
import { WithSearchParams } from "./next-test-contexts";
import { routerUrlSearch } from "./router-url-search";
import { browserTimeZone } from "./time-zone";
import type { UrlSearch } from "./url-search";
import { UrlSearchProvider } from "./url-search-context";
import { useDashboardState } from "./use-dashboard-state";

const visitThrough = <Result,>(urlSearch: UrlSearch, search: string, use: () => Result) => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <UrlSearchProvider value={urlSearch}>
      <WithSearchParams search={search}>{children}</WithSearchParams>
    </UrlSearchProvider>
  );
  return { ...renderHook(use, { wrapper }), url: () => new URLSearchParams(urlSearch.read()) };
};

const visit = <Result,>(search: string, use: () => Result) => visitThrough(fakeUrlSearch(search), search, use);

const changingBeforeTheZoneIsWritten = (change: (state: DashboardState) => DashboardState) => () => {
  const { state, update } = useDashboardState();
  useLayoutEffect(() => update(change(state)), []);
};

afterEach(() => window.history.replaceState(null, "", "/"));

describe("useDashboardState", () => {
  it("sends the time zone chosen in the URL with every request", () => {
    const { result } = visit("tz=Asia%2FTokyo", () => useDashboardState());

    expect(result.current.params.tz).toBe("Asia/Tokyo");
  });

  it("falls back to the time zone of the browser", () => {
    const { result } = visit("", () => useDashboardState());

    expect(result.current.params.tz).toBe(browserTimeZone());
  });

  it("counts the preset range on the calendar of that zone", () => {
    vi.useFakeTimers({ now: new Date("2026-11-08T02:00:00Z") });
    const { result } = visit("days=1&tz=America%2FNew_York", () => useDashboardState());
    vi.useRealTimers();

    expect(result.current.params.date_from).toBe("2026-11-07");
    expect(result.current.params.date_to).toBe("2026-11-07");
  });

  describe("the compare choice sent with requests", () => {
    const comparisonOf = (query: string) => visit(`${query}&tz=UTC`, () => useDashboardState()).result.current.comparison;

    it("is the previous period by default", () => {
      expect(comparisonOf("days=7")).toEqual({ compare: "previous_period" });
    });

    it.each(["previous_week", "previous_month", "previous_year"] as const)("is %s when asked", (compare) => {
      expect(comparisonOf(`days=1&compare=${compare}`)).toEqual({ compare });
    });

    it.each(["previous", "last_week"])("is the previous period for the old link value %s", (value) => {
      expect(comparisonOf(`days=7&compare=${value}`)).toEqual({ compare: "previous_period" });
    });

    it("is the previous period for the last 24 hours, whose dates the proxy works out", () => {
      expect(comparisonOf("range=last_24_hours")).toEqual({ compare: "previous_period" });
    });

    it.each(["this_week", "this_month", "this_year"])(
      "is the previous period for %s, which the proxy turns into the equal-length window just before",
      (preset) => {
        expect(comparisonOf(`range=${preset}`)).toEqual({ compare: "previous_period" });
      },
    );

    it("is nothing when switched off", () => {
      expect(comparisonOf("days=7&compare=off")).toBeUndefined();
    });

    it("is nothing for all time", () => {
      expect(comparisonOf("range=all_time")).toBeUndefined();
    });

    it("never carries a date", () => {
      expect(Object.keys(comparisonOf("days=7&compare=previous_week") ?? {})).toEqual(["compare"]);
    });
  });

  it("writes the browser time zone into a URL that has none, so a shared link reads the same everywhere", () => {
    const { url } = visit("days=30&domain=a.example", () => useDashboardState());

    expect(url().get("tz")).toBe(browserTimeZone());
    expect(url().get("days")).toBe("30");
    expect(url().get("domain")).toBe("a.example");
  });

  it("keeps a range picked before the time zone was written into the URL", () => {
    const { url } = visit(
      "domain=a.example",
      changingBeforeTheZoneIsWritten((state) => ({ ...state, range: { preset: "last_24_hours" } })),
    );

    expect(url().get("range")).toBe("last_24_hours");
    expect(url().get("domain")).toBe("a.example");
    expect(url().get("tz")).toBe(browserTimeZone());
  });

  it("keeps a time zone picked before the browser zone was written into the URL", () => {
    const elsewhere = browserTimeZone() === "Asia/Tokyo" ? "America/New_York" : "Asia/Tokyo";
    const { url } = visit(
      "domain=a.example",
      changingBeforeTheZoneIsWritten((state) => ({ ...state, tz: elsewhere })),
    );

    expect(url().get("tz")).toBe(elsewhere);
    expect(url().get("domain")).toBe("a.example");
  });

  it("keeps a range picked before the zone was written when the Next router writes the URL and lands late", () => {
    window.history.replaceState(null, "", "/?domain=a.example");
    const router = lateRouter();
    visitThrough(
      routerUrlSearch(router),
      "domain=a.example",
      changingBeforeTheZoneIsWritten((state) => ({ ...state, range: { preset: "last_24_hours" } })),
    );

    router.land();

    const landed = new URLSearchParams(window.location.search);
    expect(landed.get("range")).toBe("last_24_hours");
    expect(landed.get("domain")).toBe("a.example");
    expect(landed.get("tz")).toBe(browserTimeZone());
  });

  it("leaves a URL that already names a time zone alone", () => {
    const { url } = visit("tz=Asia%2FTokyo&utm_source=mail", () => useDashboardState());

    expect(url().toString()).toBe("tz=Asia%2FTokyo&utm_source=mail");
  });
});
