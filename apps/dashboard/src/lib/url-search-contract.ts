import { expect, it } from "vitest";

import type { UrlSearch } from "./url-search";

export type ContractSubject = {
  readonly urlSearch: UrlSearch;
  readonly settledHref: () => string;
};

export const itHonoursTheUrlSearchContract = (
  open: (place: { readonly pathname: string; readonly search: string }) => ContractSubject,
): void => {
  it("reads the search string without a leading question mark", () => {
    const { urlSearch } = open({ pathname: "/reports/pages", search: "days=30&tz=UTC" });

    expect(urlSearch.read()).toBe("days=30&tz=UTC");
  });

  it("reads nothing when there is no search string", () => {
    const { urlSearch } = open({ pathname: "/reports/pages", search: "" });

    expect(urlSearch.read()).toBe("");
  });

  it("reads back a replaced search string at once", () => {
    const { urlSearch } = open({ pathname: "/reports/pages", search: "days=30" });

    urlSearch.replace("range=last_24_hours&tz=UTC");

    expect(urlSearch.read()).toBe("range=last_24_hours&tz=UTC");
  });

  it("reads back the latest of several replacements at once", () => {
    const { urlSearch } = open({ pathname: "/reports/pages", search: "days=30" });

    urlSearch.replace("days=90");
    urlSearch.replace("days=1&tz=UTC");

    expect(urlSearch.read()).toBe("days=1&tz=UTC");
  });

  it("reads nothing at once after the search string is emptied", () => {
    const { urlSearch } = open({ pathname: "/reports/pages", search: "days=30" });

    urlSearch.replace("");

    expect(urlSearch.read()).toBe("");
  });

  it("keeps parameters it knows nothing about exactly as given", () => {
    const { urlSearch } = open({ pathname: "/reports/pages", search: "" });

    urlSearch.replace("utm_source=mail&next=%2Fa%3Fb&days=30");

    expect(urlSearch.read()).toBe("utm_source=mail&next=%2Fa%3Fb&days=30");
  });

  it("settles on the same page with the replaced search string", () => {
    const { urlSearch, settledHref } = open({ pathname: "/reports/pages", search: "days=30" });

    urlSearch.replace("range=last_24_hours&tz=UTC");

    expect(settledHref()).toBe("/reports/pages?range=last_24_hours&tz=UTC");
    expect(urlSearch.read()).toBe("range=last_24_hours&tz=UTC");
  });

  it("settles on the bare page when the search string is emptied", () => {
    const { urlSearch, settledHref } = open({ pathname: "/reports/pages", search: "days=30" });

    urlSearch.replace("");

    expect(settledHref()).toBe("/reports/pages");
    expect(urlSearch.read()).toBe("");
  });
};
