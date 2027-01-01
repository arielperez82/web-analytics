import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { initTinybirdAnalytics } from "./";
import { server } from "./__tests__/server";
import type { TinybirdPluginConfig } from "./tinybird-analytics-plugin";

type SentEvent = {
  readonly action: string;
  readonly raw: string;
  readonly payload: Record<string, unknown>;
};

const browser = vi.hoisted(() => ({
  listeners: new Map<string, (metric: unknown) => void>(),
}));

vi.mock("web-vitals", () => {
  const listenFor =
    (name: string) =>
    (report: (metric: unknown) => void): void => {
      browser.listeners.set(name, report);
    };
  return {
    onCLS: listenFor("CLS"),
    onFCP: listenFor("FCP"),
    onINP: listenFor("INP"),
    onLCP: listenFor("LCP"),
    onTTFB: listenFor("TTFB"),
  };
});

const MARKER = "typed-by-the-visitor";
const QUERY = `?salary=${MARKER}&utm_source=newsletter&utm_id=42`;
const FRAGMENT = `#${MARKER}`;
const PAGE = `http://localhost:3000/calculator${QUERY}${FRAGMENT}`;
const REFERRER = `https://www.partner.com/tool${QUERY}${FRAGMENT}`;
const CLEAN_PAGE =
  "http://localhost:3000/calculator?utm_source=newsletter&utm_id=42";
const CLEAN_REFERRER =
  "https://www.partner.com/tool?utm_source=newsletter&utm_id=42";

const collectEvents = (): readonly SentEvent[] => {
  const events: SentEvent[] = [];
  server.use(
    http.post("http://test.com/v0/events", async ({ request }) => {
      const raw = await request.clone().text();
      const body = JSON.parse(raw) as { action: string; payload: string };
      events.push({
        action: body.action,
        raw,
        payload: JSON.parse(body.payload) as Record<string, unknown>,
      });
      return new HttpResponse(null, { status: 202 });
    }),
  );
  return events;
};

const start = async (config: Partial<TinybirdPluginConfig> = {}) => {
  const analytics = initTinybirdAnalytics({
    token: "token",
    host: "http://test.com",
    domain: "example.com",
    enableClickTracking: true,
    ...config,
  });
  await vi.waitFor(() => {
    expect(browser.listeners.size).toBe(5);
  });
  return analytics;
};

const browserMeasuresLcp = (): void => {
  browser.listeners.get("LCP")?.({
    name: "LCP",
    value: 42,
    delta: 41,
    rating: "good",
    id: "v6-LCP",
    navigationType: "navigate",
    navigationId: 1,
    navigationURL: PAGE,
    entries: [{ name: PAGE, entryType: "navigation" }],
  });
};

const click = (href: string): void => {
  const link = document.createElement("a");
  link.setAttribute("href", href);
  link.setAttribute("data-track", "");
  document.body.replaceChildren(link);
  link.click();
};

const eventOf = async (
  events: readonly SentEvent[],
  action: string,
): Promise<SentEvent> =>
  vi.waitFor(() => {
    const event = events.find((sent) => sent.action === action);
    if (!event) throw new Error(`no ${action} sent`);
    return event;
  });

const consent = { getState: () => "granted" as const };

describe("addresses in events", () => {
  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>)["tinybirdAnalytics"];
    browser.listeners.clear();
    localStorage.clear();
    window.history.replaceState({}, "", PAGE);
    vi.spyOn(document, "referrer", "get").mockReturnValue(REFERRER);
  });

  describe("by default", () => {
    it.each([
      ["without consent", {}],
      ["with consent", { consent }],
    ])(
      "sends nothing typed into the query or fragment in any event, %s",
      async (_name, config) => {
        const events = collectEvents();
        const analytics = await start({
          ...config,
          goals: [{ name: "calculated", path: "/calculator" }],
        });

        void analytics.page();
        void analytics.track("button_clicked", { button: "signup" });
        void analytics.identify("user123", { plan: "premium" });
        browserMeasuresLcp();
        click("#pricing");
        click(PAGE);

        const actions = [
          "button_clicked",
          "calculated",
          "identify",
          "link_click",
          "link_click",
          "page_hit",
          "web_vital",
        ];
        await vi.waitFor(() => {
          expect(
            events
              .map((event) => event.action)
              .sort((a, b) => a.localeCompare(b)),
          ).toEqual(actions);
        });
        expect(
          events.filter((event) => event.raw.includes(MARKER)),
        ).toEqual([]);
      },
    );

    it("sends the page and referrer as origin, path and utm tags", async () => {
      const events = collectEvents();
      void (await start()).page();

      const { payload } = await eventOf(events, "page_hit");

      expect(payload).toMatchObject({
        href: CLEAN_PAGE,
        referrer: CLEAN_REFERRER,
        pathname: "/calculator",
        utm_source: "newsletter",
      });
      expect(payload).not.toHaveProperty("search");
      expect(payload).not.toHaveProperty("hash");
    });

    it("cleans the referrer an earlier visit stored in full", async () => {
      localStorage.setItem(
        "attribution-data",
        JSON.stringify({ utm_source: "newsletter", referrer: REFERRER }),
      );
      const events = collectEvents();
      void (await start({ consent })).page();

      const { payload } = await eventOf(events, "page_hit");

      expect(payload["original_referrer"]).toBe(CLEAN_REFERRER);
    });

    it.each([
      ["no referrer", "", ""],
      [
        "an app referrer, which has no web origin",
        "android-app://com.google.android.gm/",
        "android-app://com.google.android.gm/",
      ],
      ["a referrer that is not an address", "nonsense?a=b", ""],
      [
        "a referrer that holds a password",
        "https://user:secret@www.partner.com/tool",
        "https://www.partner.com/tool",
      ],
    ])("given %s, sends %j as %j", async (_name, referrer, sent) => {
      vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
      const events = collectEvents();
      void (await start()).page();

      const { payload } = await eventOf(events, "page_hit");

      expect(payload["referrer"]).toBe(sent);
    });

    it("sends a clicked link as origin, path and utm tags", async () => {
      const events = collectEvents();
      await start();
      click(REFERRER);

      const { payload } = await eventOf(events, "link_click");

      expect(payload).toMatchObject({
        link_url: CLEAN_REFERRER,
        link_host: "www.partner.com",
        link_path: "/tool",
        link_params: "utm_source=newsletter&utm_id=42",
        link_hash: "",
      });
    });
  });

  describe("when the site opts in to full addresses", () => {
    it("sends the page, referrer, query and fragment in full", async () => {
      const events = collectEvents();
      void (await start({ sendFullAddresses: true })).page();

      const { payload } = await eventOf(events, "page_hit");

      expect(payload).toMatchObject({
        href: PAGE,
        referrer: REFERRER,
        search: QUERY,
        hash: FRAGMENT,
      });
    });

    it("sends a clicked link in full", async () => {
      const events = collectEvents();
      await start({ sendFullAddresses: true });
      click(REFERRER);

      const { payload } = await eventOf(events, "link_click");

      expect(payload).toMatchObject({ link_url: REFERRER, link_hash: MARKER });
    });
  });

  it.each([false, true])(
    "sends only the measurement fields of a web vital (sendFullAddresses: %s)",
    async (sendFullAddresses) => {
      const events = collectEvents();
      await start({ sendFullAddresses });
      browserMeasuresLcp();

      const { payload } = await eventOf(events, "web_vital");

      expect(payload).toMatchObject({
        name: "LCP",
        value: 42,
        delta: 41,
        rating: "good",
        id: "v6-LCP",
        navigationType: "navigate",
      });
      expect(payload).not.toHaveProperty("navigationURL");
      expect(payload).not.toHaveProperty("navigationId");
      expect(payload).not.toHaveProperty("entries");
    },
  );
});
