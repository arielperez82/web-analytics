import { describe, expect, it } from "vitest";

import { drillDay, hrefFor, inProject, pageScreenFor, parseState, tenantLabel, toSearch } from "./dashboard-state";

const parse = (search: string) => parseState(new URLSearchParams(search));

describe("parseState", () => {
  it("defaults to the last 7 days with no filters", () => {
    expect(parse("")).toEqual({ range: { days: 7 }, filters: {} });
  });

  it("reads days, domain and cross-filters", () => {
    expect(parse("days=30&domain=a.com&location=DE&device=mobile-ios&browser=safari")).toEqual({
      range: { days: 30 },
      domain: "a.com",
      filters: { location: "DE", device: "mobile-ios", browser: "safari" },
    });
  });

  it("reads the source, channel and campaign filters as written", () => {
    expect(parse("source=google.com&channel=Organic+Search&campaign=50%25off").filters).toEqual({
      source: "google.com",
      channel: "Organic Search",
      campaign: "50%off",
    });
  });

  it("reads a custom day range", () => {
    expect(parse("from=2026-11-01&to=2026-11-03").range).toEqual({ from: "2026-11-01", to: "2026-11-03" });
  });

  it("prefers a custom range over days", () => {
    expect(parse("days=30&from=2026-11-01&to=2026-11-03").range).toEqual({ from: "2026-11-01", to: "2026-11-03" });
  });

  it("ignores unsupported day counts", () => {
    expect(parse("days=45").range).toEqual({ days: 7 });
  });

  it.each(["from=2026-11-01", "from=nope&to=2026-11-03", "from=2026-11-05&to=2026-11-03", "from=2026-02-31&to=2026-03-02"])(
    "ignores an invalid custom range (%s)",
    (search) => {
      expect(parse(search).range).toEqual({ days: 7 });
    },
  );

  it("drops empty filter values", () => {
    expect(parse("location=&domain=")).toEqual({ range: { days: 7 }, filters: {} });
  });
});

describe("parseState bots", () => {
  it("includes bots only for bots=1", () => {
    expect(parseState(new URLSearchParams("bots=1")).includeBots).toBe(true);
    expect(parseState(new URLSearchParams("bots=0")).includeBots).toBeUndefined();
    expect(parseState(new URLSearchParams("bots=yes")).includeBots).toBeUndefined();
    expect(parseState(new URLSearchParams("")).includeBots).toBeUndefined();
  });
});

describe("toSearch", () => {
  it("omits defaults", () => {
    expect(toSearch({ range: { days: 7 }, filters: {} })).toBe("");
  });

  it("round-trips every field", () => {
    const state = {
      range: { from: "2026-11-01", to: "2026-11-03" },
      domain: "a.com",
      filters: { location: "DE", browser: "safari", source: "google.com", channel: "Organic Search", campaign: "50%off" },
    };
    expect(parseState(new URLSearchParams(toSearch(state)))).toEqual(state);
  });

  it("writes bots=1 only when bots are included", () => {
    expect(toSearch({ range: { days: 7 }, filters: {}, includeBots: true })).toBe("bots=1");
    expect(toSearch({ range: { days: 7 }, filters: {}, includeBots: false })).toBe("");
  });

  it("round-trips including bots", () => {
    const state = { range: { days: 7 }, filters: {}, includeBots: true };
    expect(parseState(new URLSearchParams(toSearch(state)))).toEqual(state);
  });

  it("writes days when not the default", () => {
    expect(toSearch({ range: { days: 30 }, filters: {} })).toBe("days=30");
  });
});

describe("drillDay", () => {
  it("narrows the range to the clicked day and keeps other state", () => {
    expect(
      drillDay({ range: { days: 30 }, domain: "a.com", filters: { device: "bot" } }, "2026-11-05"),
    ).toEqual({
      range: { from: "2026-11-05", to: "2026-11-05" },
      grain: "hour",
      domain: "a.com",
      filters: { device: "bot" },
    });
  });

  it("clicking the selected day again returns to the default range and grain", () => {
    const state = { range: { from: "2026-11-05", to: "2026-11-05" }, grain: "day" as const, filters: {} };
    const back = drillDay(state, "2026-11-05");
    expect(back.range).toEqual({ days: 7 });
    expect(back.grain).toBeUndefined();
  });
});

describe("chart grain in the URL", () => {
  it("reads hour and day, ignoring anything else", () => {
    expect(parseState(new URLSearchParams("grain=hour")).grain).toBe("hour");
    expect(parseState(new URLSearchParams("grain=day")).grain).toBe("day");
    expect(parseState(new URLSearchParams("grain=week")).grain).toBeUndefined();
    expect(parseState(new URLSearchParams("")).grain).toBeUndefined();
  });

  it("writes the grain only when chosen, and round-trips it", () => {
    expect(toSearch({ range: { days: 7 }, filters: {} })).toBe("");
    const state = { range: { days: 7 }, grain: "hour" as const, filters: {} };
    expect(toSearch(state)).toBe("grain=hour");
    expect(parseState(new URLSearchParams(toSearch(state)))).toEqual(state);
  });
});

describe("hrefFor", () => {
  it("appends the state as a query string", () => {
    expect(hrefFor("/reports/pages", { range: { days: 30 }, filters: { location: "DE" } })).toBe(
      "/reports/pages?days=30&location=DE",
    );
  });

  it("omits the question mark for default state", () => {
    expect(hrefFor("/", { range: { days: 7 }, filters: {} })).toBe("/");
  });
});

describe("tenant", () => {
  it("is all tenants when absent", () => {
    expect(parse("").tenant).toBeUndefined();
  });

  it("reads a named tenant", () => {
    expect(parse("tenant=acme").tenant).toBe("acme");
  });

  it("reads an empty value as the no-tenant selection", () => {
    expect(parse("tenant=").tenant).toBe("");
  });

  it("round-trips a named tenant and the no-tenant selection", () => {
    for (const tenant of ["acme", ""]) {
      const state = { range: { days: 7 }, tenant, filters: {} };
      expect(parseState(new URLSearchParams(toSearch(state)))).toEqual(state);
    }
  });

  it("writes nothing for all tenants", () => {
    expect(toSearch({ range: { days: 7 }, filters: {} })).toBe("");
  });
});

describe("tenantLabel", () => {
  it("names the empty tenant No Tenant", () => {
    expect(tenantLabel("")).toBe("No Tenant");
  });

  it("shows other tenants as they are", () => {
    expect(tenantLabel("acme")).toBe("acme");
  });
});

describe("time zone in the URL", () => {
  it("reads a valid zone", () => {
    expect(parse("tz=Europe%2FMadrid").tz).toBe("Europe/Madrid");
  });

  it.each(["tz=Not%2FAZone", "tz=", "tz=x%27%3B"])("ignores an invalid zone (%s)", (search) => {
    expect(parse(search)).toEqual({ range: { days: 7 }, filters: {} });
  });

  it("writes a chosen zone and nothing when none was chosen", () => {
    expect(toSearch({ ...parse(""), tz: "Asia/Tokyo" })).toBe("tz=Asia%2FTokyo");
    expect(toSearch(parse(""))).toBe("");
  });

  it("keeps the zone when drilling into a day", () => {
    expect(drillDay({ ...parse("tz=Asia%2FTokyo") }, "2026-11-02").tz).toBe("Asia/Tokyo");
  });

  describe("calendar shortcuts in the link", () => {
    it("reads a shortcut by name", () => {
      expect(parse("range=this_week").range).toEqual({ preset: "this_week" });
    });

    it("reads the last 24 hours by name", () => {
      expect(parse("range=last_24_hours").range).toEqual({ preset: "last_24_hours" });
    });

    it("ignores a shortcut it does not know", () => {
      expect(parse("range=forever").range).toEqual({ days: 7 });
    });

    it("prefers a custom range over a shortcut", () => {
      expect(parse("range=this_week&from=2026-11-01&to=2026-11-03").range).toEqual({
        from: "2026-11-01",
        to: "2026-11-03",
      });
    });

    it("writes the shortcut by name, so the link follows the calendar", () => {
      expect(toSearch({ range: { preset: "this_month" }, filters: {} })).toBe("range=this_month");
    });
  });
});

describe("what the chart is compared with, in the link", () => {
  it("compares with the previous period unless told otherwise", () => {
    expect(parse("").compare).toBeUndefined();
  });

  it.each(["previous_week", "previous_month", "previous_year", "off"] as const)("reads the choice %s", (choice) => {
    expect(parse(`compare=${choice}`).compare).toBe(choice);
  });

  it("reads nothing else from the link", () => {
    expect(parse("compare=yesterday").compare).toBeUndefined();
  });

  it.each(["previous", "last_week", "previous_period"])("falls back to the default for %s, so an old link still opens", (value) => {
    expect(parse(`compare=${value}`).compare).toBeUndefined();
  });

  it.each(["previous_week", "previous_month", "previous_year", "off"] as const)("writes the choice %s and round-trips it", (compare) => {
    expect(toSearch({ range: { days: 7 }, filters: {}, compare })).toBe(`compare=${compare}`);
    expect(parse(toSearch({ range: { days: 1 }, filters: {}, compare })).compare).toBe(compare);
  });

  it("writes nothing for the default", () => {
    expect(toSearch({ range: { days: 7 }, filters: {} })).toBe("");
    expect(toSearch({ range: { days: 7 }, filters: {}, compare: "off" })).toBe("compare=off");
  });

  it("keeps the choice when drilling into a day", () => {
    expect(drillDay({ range: { days: 7 }, filters: {}, compare: "off" }, "2026-11-10").compare).toBe("off");
  });
});

describe("campaign dimensions", () => {
  it("leaves the choice unset until one is made, and omits it from the URL", () => {
    expect(parse("").campaignBy).toBeUndefined();
    expect(toSearch({ range: { days: 7 }, filters: {} })).toBe("");
  });

  it("reads the chosen dimensions in a fixed order, dropping unknown and repeated names", () => {
    expect(parse("utm=campaign,source,bogus,source").campaignBy).toEqual(["source", "campaign"]);
  });

  it("ignores an empty or wholly unknown choice", () => {
    expect(parse("utm=").campaignBy).toBeUndefined();
    expect(parse("utm=bogus").campaignBy).toBeUndefined();
  });

  it("writes and round-trips a chosen set", () => {
    const state = { range: { days: 7 as const }, filters: {}, campaignBy: ["source", "medium", "term"] as const };
    expect(toSearch(state)).toBe("utm=source%2Cmedium%2Cterm");
    expect(parseState(new URLSearchParams(toSearch(state)))).toEqual(state);
  });

  it("omits a choice equal to the default source and medium", () => {
    expect(toSearch({ range: { days: 7 }, filters: {}, campaignBy: ["source", "medium"] })).toBe("");
  });
});

describe("pageScreenFor", () => {
  it("sends an overview link that names a page to that page's own screen, keeping every other setting", () => {
    expect(pageScreenFor({ domain: "a.example", page: "/pricing", location: "FR", days: "30" })).toBe(
      "/reports/paths?domain=a.example&page=%2Fpricing&location=FR&days=30",
    );
  });

  it("keeps a setting given twice as it was given", () => {
    expect(pageScreenFor({ page: "/pricing", utm: ["source", "medium"] })).toBe("/reports/paths?page=%2Fpricing&utm=source&utm=medium");
  });

  it.each([{}, { domain: "a.example" }, { page: "pricing" }, { page: "" }, { page: `/${"a".repeat(1000)}` }])(
    "leaves the overview where it is without a page it can show: %o",
    (query) => {
      expect(pageScreenFor(query)).toBeUndefined();
    },
  );
});

describe("chosen page", () => {
  it("is unset until one is chosen, and omitted from the URL", () => {
    expect(parse("").page).toBeUndefined();
    expect(toSearch({ range: { days: 7 }, filters: {} })).toBe("");
  });

  it("is read from a page that starts with a slash and written back, apart from the filters", () => {
    const state = { range: { days: 7 as const }, filters: { location: "ES" }, page: "/docs/install" };
    expect(parse("page=%2Fdocs%2Finstall").page).toBe("/docs/install");
    expect(parse("page=%2Fdocs%2Finstall").filters).toEqual({});
    expect(toSearch(state)).toBe("page=%2Fdocs%2Finstall&location=ES");
    expect(parseState(new URLSearchParams(toSearch(state)))).toEqual(state);
  });

  it("ignores a page that does not start with a slash, is empty or is over 1000 characters", () => {
    expect(parse("page=docs").page).toBeUndefined();
    expect(parse("page=").page).toBeUndefined();
    expect(parse(`page=/${"a".repeat(1000)}`).page).toBeUndefined();
    expect(parse(`page=/${"a".repeat(999)}`).page).toBeDefined();
  });
});


describe("funnel steps", () => {
  it("are unset until given, and omitted from the URL", () => {
    expect(parse("").steps).toBeUndefined();
  });

  it("are kept as written, even when invalid, so the funnel can say what is wrong", () => {
    expect(parse("steps=%5B%7B%22path%22%3A%22%2F%22%7D%5D").steps).toBe('[{"path":"/"}]');
    expect(parse("steps=nonsense").steps).toBe("nonsense");
  });

  it("survive a change of range", () => {
    const state = { range: { days: 7 as const }, filters: {}, steps: '[{"path":"/"},{"event":"signup"}]' };
    const next = parseState(new URLSearchParams(toSearch({ ...state, range: { days: 30 } })));
    expect(next.steps).toBe(state.steps);
    expect(next.range).toEqual({ days: 30 });
  });
});

describe("conversion path choices", () => {
  it("are unset until chosen, and omitted from the URL", () => {
    const state = parse("");
    expect(state.goal).toBeUndefined();
    expect(state.depth).toBeUndefined();
    expect(toSearch(state)).toBe("");
  });

  it("read a goal by name and a depth, write them back and survive a change of range", () => {
    const state = { range: { days: 7 as const }, filters: {}, goal: "Real signups", depth: 5 };
    expect(toSearch(state)).toBe("goal=Real+signups&depth=5");
    const next = parseState(new URLSearchParams(toSearch({ ...state, range: { days: 30 } })));
    expect(next).toEqual({ ...state, range: { days: 30 } });
  });

  it("ignore an empty goal and a depth the report cannot follow", () => {
    expect(parse("goal=").goal).toBeUndefined();
    expect(parse(`goal=${"g".repeat(61)}`).goal).toBeUndefined();
    expect(parse(`goal=${"g".repeat(60)}`).goal).toBeDefined();
    for (const depth of ["0", "6", "2.5", "x", ""]) expect(parse(`depth=${depth}`).depth).toBeUndefined();
    expect(parse("depth=1").depth).toBe(1);
  });
});

describe("the project in the URL", () => {
  it("is read and written back", () => {
    expect(parse("project=globex&days=30")).toEqual({ project: "globex", range: { days: 30 }, filters: {} });
    expect(toSearch(parse("project=globex&days=30"))).toBe("days=30&project=globex");
  });

  it("is left out when blank", () => {
    expect(parse("project=")).toEqual({ range: { days: 7 }, filters: {} });
  });

  it("keeps how the viewer looks at the figures when it changes, and drops what belongs to the last project", () => {
    const search =
      "project=acme&days=30&bots=1&tz=UTC&grain=hour&compare=off&utm=source" +
      "&tenant=t&domain=a.com&page=%2Fpricing&steps=x&goal=Signup&depth=4&location=FR&campaign=spring";

    expect(inProject(parse(search), "globex")).toEqual({
      project: "globex",
      range: { days: 30 },
      includeBots: true,
      tz: "UTC",
      grain: "hour",
      compare: "off",
      campaignBy: ["source"],
      filters: {},
    });
  });
});
