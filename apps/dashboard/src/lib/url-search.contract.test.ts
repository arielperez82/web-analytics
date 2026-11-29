// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { hrefWithSearch } from "./dashboard-state";
import { fakeUrlSearch } from "./fake-url-search";
import { historyUrlSearch } from "./history-url-search";
import { lateRouter } from "./late-router";
import { routerUrlSearch } from "./router-url-search";
import { itHonoursTheUrlSearchContract } from "./url-search-contract";

const visit = ({ pathname, search }: { readonly pathname: string; readonly search: string }) =>
  window.history.replaceState(null, "", hrefWithSearch(pathname, search));

const addressBar = () => `${window.location.pathname}${window.location.search}`;

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("historyUrlSearch", () => {
  itHonoursTheUrlSearchContract((place) => {
    visit(place);
    return { urlSearch: historyUrlSearch, settledHref: addressBar };
  });

  it("hands the browser the page path along with the search string", () => {
    visit({ pathname: "/reports/pages", search: "days=30" });
    const replaceState = vi.spyOn(window.history, "replaceState");

    historyUrlSearch.replace("days=90");

    expect(replaceState.mock.calls.map(([, , href]) => href)).toEqual(["/reports/pages?days=90"]);
  });

  it("does not add an entry to the browser history", () => {
    window.history.pushState(null, "", "/reports/pages?days=30");
    const before = window.history.length;

    historyUrlSearch.replace("days=90");

    expect(window.history.length).toBe(before);
  });
});

describe("routerUrlSearch, with a router that lands late", () => {
  itHonoursTheUrlSearchContract((place) => {
    visit(place);
    const router = lateRouter();
    return {
      urlSearch: routerUrlSearch(router),
      settledHref: () => {
        router.land();
        return addressBar();
      },
    };
  });

  it("hands the router the page path along with the search string, and asks it not to scroll", () => {
    visit({ pathname: "/reports/pages", search: "days=30" });
    const asked = vi.fn();

    routerUrlSearch({ replace: asked }).replace("days=90");

    expect(asked.mock.calls).toEqual([["/reports/pages?days=90", { scroll: false }]]);
  });

  it("reads the address bar again once it has moved on from what was asked", () => {
    visit({ pathname: "/reports/pages", search: "days=30" });
    const router = lateRouter();
    const urlSearch = routerUrlSearch(router);
    urlSearch.replace("days=90");
    router.land();

    window.history.replaceState(null, "", "/reports/pages?days=1");

    expect(urlSearch.read()).toBe("days=1");
  });

  it("forgets what it asked for once the address bar has moved, even if the bar comes back", () => {
    visit({ pathname: "/reports/pages", search: "days=30" });
    const router = lateRouter();
    const urlSearch = routerUrlSearch(router);
    urlSearch.replace("days=90");
    router.land();
    urlSearch.read();

    window.history.replaceState(null, "", "/reports/pages?days=30");

    expect(urlSearch.read()).toBe("days=30");
  });

  it("reads the address bar when the viewer left the page before the router landed", () => {
    visit({ pathname: "/reports/pages", search: "days=30" });
    const urlSearch = routerUrlSearch(lateRouter());
    urlSearch.replace("days=90");

    window.history.replaceState(null, "", "/speed?days=30");

    expect(urlSearch.read()).toBe("days=30");
  });
});

describe("fakeUrlSearch", () => {
  itHonoursTheUrlSearchContract(({ pathname, search }) => {
    const urlSearch = fakeUrlSearch(search);
    return { urlSearch, settledHref: () => hrefWithSearch(pathname, urlSearch.read()) };
  });
});

describe("hrefWithSearch", () => {
  it("is the bare path when the search string is empty", () => {
    expect(hrefWithSearch("/reports/pages", "")).toBe("/reports/pages");
  });

  it("joins the path and the search string with one question mark", () => {
    expect(hrefWithSearch("/reports/pages", "days=30")).toBe("/reports/pages?days=30");
  });

  it("does not double a question mark the search string already starts with", () => {
    expect(hrefWithSearch("/reports/pages", "?days=30")).toBe("/reports/pages?days=30");
  });

  it("is the bare path when the search string is only a question mark", () => {
    expect(hrefWithSearch("/reports/pages", "?")).toBe("/reports/pages");
  });
});
