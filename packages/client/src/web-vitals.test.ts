import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Metric } from "web-vitals";

import { initTinybirdAnalytics } from "./";
import { server } from "./__tests__/server";

type MetricName = Metric["name"];
type SentEvent = { action: string; payload: Record<string, unknown> };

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

const ALL_VITALS: readonly MetricName[] = ["CLS", "FCP", "INP", "LCP", "TTFB"];

const metricFor = (name: MetricName) => ({
  name,
  value: 42,
  delta: 42,
  rating: "good",
  id: `v6-${name}`,
  navigationType: "navigate",
  entries: [],
});

const browserMeasures = (name: MetricName): void => {
  browser.listeners.get(name)?.(metricFor(name));
};

const sentEvents = (): readonly SentEvent[] => {
  const events: SentEvent[] = [];
  server.use(
    http.post("http://test.com/v0/events", async ({ request }) => {
      const body = (await request.clone().json()) as {
        action: string;
        payload: string;
      };
      events.push({
        action: body.action,
        payload: JSON.parse(body.payload) as Record<string, unknown>,
      });
      return new HttpResponse(null, { status: 202 });
    }),
  );
  return events;
};

const site = { token: "token", host: "http://test.com", domain: "example.com" };

describe("web vitals", () => {
  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>)["tinybirdAnalytics"];
    browser.listeners.clear();
    localStorage.clear();
  });

  describe("when left at the default", () => {
    it("sends each of the five vitals the browser measures as a web_vital event", async () => {
      const events = sentEvents();
      initTinybirdAnalytics(site);

      await vi.waitFor(() => {
        expect(browser.listeners.size).toBe(ALL_VITALS.length);
      });
      ALL_VITALS.forEach(browserMeasures);

      await vi.waitFor(() => {
        expect(events).toHaveLength(ALL_VITALS.length);
      });
      expect(events.every((event) => event.action === "web_vital")).toBe(true);
      expect(new Set(events.map((event) => event.payload["name"]))).toEqual(
        new Set(ALL_VITALS),
      );
      expect(
        events.find((event) => event.payload["name"] === "LCP")?.payload,
      ).toMatchObject({ value: 42, delta: 42, rating: "good", id: "v6-LCP" });
    });
  });

  describe("when turned off", () => {
    it("does not listen for any vital", async () => {
      initTinybirdAnalytics({ ...site, webVitals: false });

      await vi.waitFor(() => {
        expect(window.tinybirdAnalytics).toBeDefined();
      });
      expect([...browser.listeners.keys()]).toEqual([]);
    });
  });
});
