import { describe, expect, it } from "vitest";

import { upToDateWorkspace } from "@/test/up-to-date-workspace";

import { loadSeries, type SeriesDeps } from "./series-loader";

type Rows = readonly unknown[] | undefined;

const fakeDeps = (
  rowsFor: (url: URL) => Rows,
  engagementFor: (url: URL) => Rows = () => undefined,
): { readonly deps: SeriesDeps; readonly urls: URL[] } => {
  const urls: URL[] = [];
  const deps: SeriesDeps = {
    tinybird: { host: "http://tb.test", token: "t" },
    filtersOf: upToDateWorkspace,
    tenantId: "acme",
    now: () => new Date("2026-11-17T18:30:12.345Z"),
    fetch: async (url) => {
      const parsed = new URL(String(url));
      urls.push(parsed);
      const data = parsed.pathname.includes("engagement_series")
        ? engagementFor(parsed)
        : rowsFor(parsed);
      return data === undefined
        ? new Response("boom", { status: 500 })
        : new Response(JSON.stringify({ data }), { status: 200 });
    },
  };
  return { deps, urls };
};

const seriesCalls = (urls: readonly URL[]) =>
  urls.filter((url) => !url.pathname.includes("engagement_series"));

const load = (query: string, deps: SeriesDeps, authenticated = true) =>
  loadSeries({ query: new URLSearchParams(query), authenticated }, deps);

const counts = { sessions: 0, known: 0, anonymous: 0, pageviews: 0 };

const noPrevious = {
  previous_date: null,
  previous_sessions: null,
  previous_known: null,
  previous_anonymous: null,
  previous_pageviews: null,
};

const pairedDay = (
  date: string,
  sessions: number,
  previousDate: string,
  previousSessions: number,
) => ({
  date,
  ...counts,
  sessions,
  value: sessions,
  previous_date: previousDate,
  previous_sessions: previousSessions,
  previous_known: 0,
  previous_anonymous: 0,
  previous_pageviews: 0,
});

const byCompare = (url: URL) =>
  url.searchParams.has("compare")
    ? [
        pairedDay("2026-11-16", 5, "2026-11-09", 3),
        pairedDay("2026-11-17", 7, "2026-11-10", 4),
      ]
    : [
        { date: "2026-11-16", ...counts, sessions: 5, value: 5, ...noPrevious },
        { date: "2026-11-17", ...counts, sessions: 7, value: 7, ...noPrevious },
      ];

const hourRow = (
  label: string,
  value: number | null,
  previousLabel: string | null,
  previous: number | null,
) => ({
  hour: null,
  label,
  ...counts,
  value,
  sessions: value,
  previous_hour: null,
  previous_label: previousLabel,
  previous_value: previous,
  previous_sessions: previous,
  previous_known: previous === null ? null : 0,
  previous_anonymous: previous === null ? null : 0,
  previous_pageviews: previous === null ? null : 0,
});

describe("loadSeries", () => {
  it("asks the day pipe once for the range and the comparison it names, and passes its pairs on", async () => {
    const { deps, urls } = fakeDeps(byCompare);
    const result = await load(
      "date_from=2026-11-16&date_to=2026-11-17&compare=previous_week&metric=sessions",
      deps,
    );
    expect(
      seriesCalls(urls).map((u) => [
        u.pathname,
        u.searchParams.get("date_from"),
        u.searchParams.get("date_to"),
        u.searchParams.get("compare"),
      ]),
    ).toEqual([
      [
        "/v0/pipes/daily_series.json",
        "2026-11-16",
        "2026-11-17",
        "previous_week",
      ],
    ]);
    expect(result).toEqual({
      status: 200,
      body: {
        grain: "day",
        series: expect.objectContaining({
          sessions: [
            {
              label: "2026-11-16",
              current: 5,
              previousLabel: "2026-11-09",
              previous: 3,
            },
            {
              label: "2026-11-17",
              current: 7,
              previousLabel: "2026-11-10",
              previous: 4,
            },
          ],
        }),
      },
    });
  });

  it("keeps the filters, the zone and the choice on every day call, and asks for no single metric", async () => {
    const { deps, urls } = fakeDeps(byCompare);
    await load(
      "date_from=2026-11-16&date_to=2026-11-17&compare=previous_week&metric=known&location=ES&tz=Europe%2FMadrid",
      deps,
    );
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      expect(url.searchParams.has("metric")).toBe(false);
      expect(url.searchParams.get("location")).toBe("ES");
      expect(url.searchParams.get("tz")).toBe("Europe/Madrid");
      expect(url.searchParams.get("compare")).toBe("previous_week");
      expect(url.searchParams.has("grain")).toBe(false);
    }
  });

  it("leaves the counterpart empty when there is nothing to compare with", async () => {
    const { deps, urls } = fakeDeps(byCompare);
    const result = await load("date_from=2026-11-16&date_to=2026-11-17", deps);
    expect(seriesCalls(urls)).toHaveLength(1);
    expect(result.body).toMatchObject({
      series: {
        sessions: [
          { previousLabel: null, previous: null },
          { previousLabel: null, previous: null },
        ],
      },
    });
  });

  it("leaves all time for the pipe to start at the first day with data and compare from there", async () => {
    const { deps, urls } = fakeDeps(byCompare);
    const result = await load(
      "date_from=1970-01-01&date_to=2026-11-17&compare=previous_period",
      deps,
    );
    expect(result.status).toBe(200);
    expect(
      seriesCalls(urls).map((u) => [
        u.searchParams.get("date_from"),
        u.searchParams.get("compare"),
      ]),
    ).toEqual([["1970-01-01", "previous_period"]]);
  });

  it("asks each hourly pipe once with the days, the zone and the choice, and passes its labels on", async () => {
    const { deps, urls } = fakeDeps(() => [
      hourRow("2026-03-29 01:00:00", 0, "2026-03-28 01:00:00", 0),
      hourRow("2026-03-29 02:00:00", null, "2026-03-28 02:00:00", 1),
    ]);
    const result = await load(
      "grain=hour&tz=Europe%2FMadrid&date_from=2026-03-29&date_to=2026-03-29&compare=previous_period",
      deps,
    );
    expect(
      urls.map((u) => [
        u.pathname,
        u.searchParams.get("date_from"),
        u.searchParams.get("tz"),
        u.searchParams.get("compare"),
        u.searchParams.has("from_at"),
        u.searchParams.has("bucket_hours"),
      ]),
    ).toEqual([
      [
        "/v0/pipes/hourly_series.json",
        "2026-03-29",
        "Europe/Madrid",
        "previous_period",
        false,
        false,
      ],
      [
        "/v0/pipes/hourly_engagement_series.json",
        "2026-03-29",
        "Europe/Madrid",
        "previous_period",
        false,
        false,
      ],
    ]);
    expect(result.body).toMatchObject({
      grain: "hour",
      series: {
        sessions: [
          {
            label: "2026-03-29 01:00:00",
            current: 0,
            previousLabel: "2026-03-28 01:00:00",
            previous: 0,
          },
          {
            label: "2026-03-29 02:00:00",
            current: null,
            previousLabel: "2026-03-28 02:00:00",
            previous: 1,
          },
        ],
      },
    });
  });

  it("passes an hour without a counterpart on as empty, not zero", async () => {
    const { deps } = fakeDeps(() => [
      hourRow("2026-10-25 02:00:00+01:00", 3, null, null),
    ]);
    const result = await load(
      "grain=hour&tz=Europe%2FMadrid&date_from=2026-10-25&date_to=2026-10-25&compare=previous_period",
      deps,
    );
    expect(result.body).toMatchObject({
      series: {
        sessions: [
          {
            label: "2026-10-25 02:00:00+01:00",
            current: 3,
            previousLabel: null,
            previous: null,
          },
        ],
      },
    });
  });

  it("leaves an open window for the pipes to close, giving both one instant as now so they close it on the same hour", async () => {
    const { deps, urls } = fakeDeps(() => [
      hourRow("2026-11-17 16:00:00", 2, "2026-11-16 16:00:00", 1),
    ]);
    const readings = [
      "2026-11-17T18:30:12.345Z",
      "2026-11-17T19:00:05.000Z",
    ].values();
    const ticking = {
      ...deps,
      now: () => new Date(readings.next().value ?? "2026-11-17T20:00:00.000Z"),
    };
    await load(
      "grain=hour&tz=UTC&from_at=2026-11-17T16:00:00Z&compare=previous_week",
      ticking,
    );
    expect(
      urls.map((u) => [
        u.searchParams.get("from_at"),
        u.searchParams.has("to_at"),
        u.searchParams.get("as_of"),
        u.searchParams.get("compare"),
      ]),
    ).toEqual([
      ["2026-11-17T16:00:00Z", false, "2026-11-17T18:30:12Z", "previous_week"],
      ["2026-11-17T16:00:00Z", false, "2026-11-17T18:30:12Z", "previous_week"],
    ]);
  });

  it.each([
    [
      "a closed window",
      "grain=hour&tz=UTC&from_at=2026-11-17T16:00:00Z&to_at=2026-11-18T16:00:00Z",
    ],
    [
      "a day range",
      "grain=hour&tz=UTC&date_from=2026-11-17&date_to=2026-11-17",
    ],
  ])(
    "gives no instant as now for %s, which has nothing to close",
    async (_name, query) => {
      const { deps, urls } = fakeDeps(() => [
        hourRow("2026-11-17 16:00:00", 2, null, null),
      ]);
      await load(query, deps);
      expect(urls.map((u) => u.searchParams.has("as_of"))).toEqual([
        false,
        false,
      ]);
    },
  );

  it.each([
    [
      "an unknown choice",
      "date_from=2026-11-16&date_to=2026-11-17&compare=yesterday",
    ],
    [
      "the old choice previous",
      "date_from=2026-11-16&date_to=2026-11-17&compare=previous",
    ],
    [
      "the old choice last_week",
      "date_from=2026-11-16&date_to=2026-11-17&compare=last_week",
    ],
    [
      "a client-made compare_from",
      "date_from=2026-11-16&date_to=2026-11-17&compare_from=2026-11-09&compare_to=2026-11-10",
    ],
    [
      "a client-made compare_from_at",
      "grain=hour&from_at=2026-11-17T16:00:00Z&compare_from_at=2026-11-16T16:00:00Z",
    ],
    [
      "a choice next to client-made dates",
      "date_from=2026-11-16&date_to=2026-11-17&compare=previous_period&compare_to=2026-11-10",
    ],
  ])("refuses %s with a 400 and calls nothing", async (_name, query) => {
    const { deps, urls } = fakeDeps(byCompare);
    const result = await load(query, deps);
    expect(result.status).toBe(400);
    expect(urls).toHaveLength(0);
  });

  it("fails as a whole when the hourly counts fail", async () => {
    const { deps } = fakeDeps(
      () => undefined,
      () => [hourRow("2026-11-17 16:00:00", 2, null, null)],
    );
    const result = await load(
      "grain=hour&tz=UTC&from_at=2026-11-17T16:00:00Z&to_at=2026-11-18T16:00:00Z",
      deps,
    );
    expect(result).toEqual({ status: 502, body: { error: "Upstream error" } });
  });

  it("passes on the day pipe's refusal of an exact window", async () => {
    const { deps } = fakeDeps(byCompare);
    const refusing: SeriesDeps = {
      ...deps,
      fetch: async () =>
        new Response(
          JSON.stringify({
            error:
              "A daily series is read in whole days: give date_from and date_to, not from_at or to_at",
          }),
          { status: 400 },
        ),
    };
    const result = await load(
      "grain=day&from_at=2026-11-17T16:00:00Z&to_at=2026-11-18T16:00:00Z",
      refusing,
    );
    expect(result).toEqual({
      status: 400,
      body: {
        error:
          "A daily series is read in whole days: give date_from and date_to, not from_at or to_at",
      },
    });
  });

  it("is closed to anyone who is not signed in, without calling Tinybird", async () => {
    const { deps, urls } = fakeDeps(byCompare);
    const result = await load(
      "date_from=2026-11-16&date_to=2026-11-17",
      deps,
      false,
    );
    expect(result.status).toBe(401);
    expect(urls).toHaveLength(0);
  });

  it("answers for every metric from the one call", async () => {
    const day = (
      date: string,
      scale: number,
      previousDate: string,
      previousScale: number,
    ) => ({
      date,
      value: scale,
      sessions: scale,
      known: scale + 1,
      anonymous: scale + 2,
      pageviews: scale + 3,
      previous_date: previousDate,
      previous_value: previousScale,
      previous_sessions: previousScale,
      previous_known: previousScale + 1,
      previous_anonymous: previousScale + 2,
      previous_pageviews: previousScale + 3,
    });
    const { deps, urls } = fakeDeps(() => [
      day("2026-11-16", 10, "2026-11-09", 1),
      day("2026-11-17", 20, "2026-11-10", 2),
    ]);

    const result = await load(
      "date_from=2026-11-16&date_to=2026-11-17&compare=previous_week",
      deps,
    );

    expect(seriesCalls(urls)).toHaveLength(1);
    const paired = (
      label: string,
      previousLabel: string,
      current: number,
      previous: number,
    ) => ({
      label,
      current,
      previousLabel,
      previous,
    });
    expect(result.body).toEqual({
      grain: "day",
      series: {
        sessions: [
          paired("2026-11-16", "2026-11-09", 10, 1),
          paired("2026-11-17", "2026-11-10", 20, 2),
        ],
        known: [
          paired("2026-11-16", "2026-11-09", 11, 2),
          paired("2026-11-17", "2026-11-10", 21, 3),
        ],
        anonymous: [
          paired("2026-11-16", "2026-11-09", 12, 3),
          paired("2026-11-17", "2026-11-10", 22, 4),
        ],
        pageviews: [
          paired("2026-11-16", "2026-11-09", 13, 4),
          paired("2026-11-17", "2026-11-10", 23, 5),
        ],
      },
    });
  });

  it("answers with the metrics it has when a pipe lacks one", async () => {
    const { deps } = fakeDeps(() => [
      { date: "2026-11-16", value: 8, sessions: 1, known: 2, anonymous: 3 },
    ]);

    const result = await load("date_from=2026-11-16&date_to=2026-11-16", deps);

    expect(result.status).toBe(200);
    expect(
      Object.keys((result.body as { series: object }).series).sort(),
    ).toEqual(["anonymous", "known", "sessions"]);
  });

  it("leaves out a metric that any row lacks, in either period", async () => {
    const { deps } = fakeDeps(() => [
      {
        ...pairedDay("2026-11-16", 1, "2026-11-09", 1),
        previous_pageviews: undefined,
      },
    ]);

    const result = await load(
      "date_from=2026-11-16&date_to=2026-11-16&compare=previous_week",
      deps,
    );

    expect(
      Object.keys((result.body as { series: object }).series).sort(),
    ).toEqual(["anonymous", "known", "sessions"]);
  });

  const MALFORMED = {
    status: 502,
    body: { error: "The series feed is malformed" },
  };

  it.each([
    ["a row without its label", [{ ...counts, sessions: 1, value: 1 }]],
    [
      "a label that is not text",
      [{ date: 20261116, ...counts, sessions: 1, value: 1 }],
    ],
    ["a row that is not a record", [null]],
  ])("refuses to answer when the counts hold %s", async (_name, rows) => {
    const { deps } = fakeDeps(() => rows);

    expect(await load("date_from=2026-11-16&date_to=2026-11-16", deps)).toEqual(
      MALFORMED,
    );
  });

  it("refuses to answer when a compared row has a counterpart label that is not text", async () => {
    const { deps } = fakeDeps(() => [
      {
        ...pairedDay("2026-11-16", 5, "2026-11-09", 3),
        previous_date: 20261109,
      },
    ]);

    expect(
      await load(
        "date_from=2026-11-16&date_to=2026-11-16&compare=previous_week",
        deps,
      ),
    ).toEqual(MALFORMED);
  });

  it("refuses to answer when the counts come without rows", async () => {
    const { deps } = fakeDeps(byCompare);
    const rowless: SeriesDeps = {
      ...deps,
      fetch: async () =>
        new Response(JSON.stringify({ rows: [] }), { status: 200 }),
    };

    expect(
      await load("date_from=2026-11-16&date_to=2026-11-16", rowless),
    ).toEqual(MALFORMED);
  });

  it("leaves out a metric with a value that is not a number, instead of showing it as gaps", async () => {
    const { deps } = fakeDeps(() => [
      { date: "2026-11-16", ...counts, sessions: 1, value: 1, known: "many" },
    ]);

    const result = await load("date_from=2026-11-16&date_to=2026-11-16", deps);

    expect(
      Object.keys((result.body as { series: object }).series).sort(),
    ).toEqual(["anonymous", "pageviews", "sessions"]);
  });

  it("refuses to answer when the pipe has no metric at all", async () => {
    const { deps } = fakeDeps(() => [{ date: "2026-11-16", value: 9 }]);

    const result = await load("date_from=2026-11-16&date_to=2026-11-16", deps);

    expect(result).toEqual({
      status: 502,
      body: { error: "The series feed is missing a metric" },
    });
  });

  describe("bounce rate and average session", () => {
    const engagementDay = (
      date: string,
      [bounce, average]: readonly [number | null, number | null],
      previousDate: string,
      [previousBounce, previousAverage]: readonly [
        number | null,
        number | null,
      ],
    ) => ({
      date,
      session_count: 1,
      bounce_rate_percent: bounce,
      avg_session_sec: average,
      previous_date: previousDate,
      previous_session_count: 1,
      previous_bounce_rate_percent: previousBounce,
      previous_avg_session_sec: previousAverage,
    });
    const engagementByStart = () => [
      engagementDay("2026-11-16", [40, 90], "2026-11-09", [30, 60]),
      engagementDay("2026-11-17", [50, 100], "2026-11-10", [20, 70]),
    ];
    const both =
      "date_from=2026-11-16&date_to=2026-11-17&compare=previous_week";

    it("pairs both with the comparison, from the engagement pipe, in the same call", async () => {
      const { deps, urls } = fakeDeps(byCompare, engagementByStart);

      const result = await load(both, deps);

      expect(
        urls.filter(
          (url) => url.pathname === "/v0/pipes/daily_engagement_series.json",
        ),
      ).toHaveLength(1);
      expect(result.body).toMatchObject({
        series: {
          bounce_rate: [
            {
              label: "2026-11-16",
              current: 40,
              previousLabel: "2026-11-09",
              previous: 30,
            },
            {
              label: "2026-11-17",
              current: 50,
              previousLabel: "2026-11-10",
              previous: 20,
            },
          ],
          avg_session: [
            {
              label: "2026-11-16",
              current: 90,
              previousLabel: "2026-11-09",
              previous: 60,
            },
            {
              label: "2026-11-17",
              current: 100,
              previousLabel: "2026-11-10",
              previous: 70,
            },
          ],
        },
      });
    });

    it("asks the engagement pipe for the same range, filters, zone and choice as the counts, and no metric", async () => {
      const { deps, urls } = fakeDeps(byCompare, engagementByStart);

      await load(`${both}&location=ES&tz=Europe%2FMadrid`, deps);

      for (const url of urls.filter((u) =>
        u.pathname.includes("engagement_series"),
      )) {
        expect(url.searchParams.get("location")).toBe("ES");
        expect(url.searchParams.get("tz")).toBe("Europe/Madrid");
        expect(url.searchParams.get("compare")).toBe("previous_week");
        expect(url.searchParams.has("metric")).toBe(false);
      }
    });

    it("keeps a day with no sessions as a gap, not a zero, in either period", async () => {
      const { deps } = fakeDeps(byCompare, () => [
        engagementDay("2026-11-16", [40, 90], "2026-11-09", [null, null]),
        engagementDay("2026-11-17", [null, null], "2026-11-10", [20, 70]),
      ]);

      const result = await load(both, deps);

      const series = (
        result.body as {
          series: Record<
            string,
            { current: number | null; previous: number | null }[]
          >;
        }
      ).series;
      expect(
        series.bounce_rate?.map((point) => [point.current, point.previous]),
      ).toEqual([
        [40, null],
        [null, 20],
      ]);
      expect(
        series.avg_session?.map((point) => [point.current, point.previous]),
      ).toEqual([
        [90, null],
        [null, 70],
      ]);
    });

    it("with a page in context, passes the page on to both pipes and adds its exit rate, paired with the comparison", async () => {
      const { deps, urls } = fakeDeps(byCompare, () =>
        engagementByStart().map((row, index) => ({
          ...row,
          exit_rate_percent: [60, null][index],
          previous_exit_rate_percent: [50, 25][index],
        })),
      );

      const result = await load(`${both}&page=%2Fpricing`, deps);

      expect(urls.map((url) => url.searchParams.get("page"))).toEqual(["/pricing", "/pricing"]);
      expect(
        (result.body as { series: Record<string, { current: number | null; previous: number | null }[]> }).series.exit_rate?.map(
          (point) => [point.current, point.previous],
        ),
      ).toEqual([
        [60, 50],
        [null, 25],
      ]);
    });

    it("with a page in context, adds its entry rate and landing share, each paired with the comparison", async () => {
      const { deps } = fakeDeps(byCompare, () =>
        engagementByStart().map((row, index) => ({
          ...row,
          exit_rate_percent: 60,
          previous_exit_rate_percent: 50,
          entry_rate_percent: [40, null][index],
          previous_entry_rate_percent: [30, 20][index],
          landing_share_percent: [12.5, 0][index],
          previous_landing_share_percent: [10, null][index],
        })),
      );

      const result = await load(`${both}&page=%2Fpricing`, deps);

      const series = (result.body as { series: Record<string, { current: number | null; previous: number | null }[]> }).series;
      expect(series.entry_rate?.map((point) => [point.current, point.previous])).toEqual([
        [40, 30],
        [null, 20],
      ]);
      expect(series.landing_share?.map((point) => [point.current, point.previous])).toEqual([
        [12.5, 10],
        [0, null],
      ]);
    });

    it("has no exit rate, entry rate or landing share without a page in context, even when the pipe sends their empty columns", async () => {
      const { deps } = fakeDeps(byCompare, () =>
        engagementByStart().map((row) => ({
          ...row,
          exit_rate_percent: null,
          previous_exit_rate_percent: null,
          entry_rate_percent: null,
          previous_entry_rate_percent: null,
          landing_share_percent: null,
          previous_landing_share_percent: null,
        })),
      );

      const result = await load(both, deps);

      expect(Object.keys((result.body as { series: object }).series)).toEqual(
        expect.not.arrayContaining(["exit_rate", "entry_rate", "landing_share"]),
      );
    });

    it("still leaves out a count whose column is absent", async () => {
      const { deps } = fakeDeps(
        (url) => byCompare(url).map((row) => ({ ...row, sessions: undefined })),
        engagementByStart,
      );

      const result = await load(both, deps);

      expect(
        Object.keys((result.body as { series: object }).series),
      ).not.toContain("sessions");
    });

    it("still answers the counts when only the engagement pipe fails", async () => {
      const { deps } = fakeDeps(byCompare, () => undefined);

      const result = await load(both, deps);

      expect(result.status).toBe(200);
      expect(
        Object.keys((result.body as { series: object }).series).sort(),
      ).toEqual(["anonymous", "known", "pageviews", "sessions"]);
    });

    it("leaves out only the one it cannot read when a row lacks a field", async () => {
      const { deps } = fakeDeps(byCompare, () => [
        {
          date: "2026-11-16",
          session_count: 1,
          bounce_rate_percent: 40,
          previous_date: null,
        },
        {
          date: "2026-11-17",
          session_count: 1,
          bounce_rate_percent: 50,
          previous_date: null,
        },
      ]);

      const result = await load(
        "date_from=2026-11-16&date_to=2026-11-17",
        deps,
      );

      const keys = Object.keys((result.body as { series: object }).series);
      expect(keys).toContain("bounce_rate");
      expect(keys).not.toContain("avg_session");
    });

    it("still answers the counts, without engagement, when an engagement row has no label", async () => {
      const { deps } = fakeDeps(byCompare, () =>
        engagementByStart().map((row) =>
          Object.fromEntries(
            Object.entries(row).filter(([key]) => key !== "date"),
          ),
        ),
      );

      const result = await load(both, deps);

      expect(result.status).toBe(200);
      expect(
        Object.keys((result.body as { series: object }).series),
      ).not.toContain("bounce_rate");
    });

    it("still answers the counts when the engagement pipe answers with a body it cannot read", async () => {
      const { deps } = fakeDeps(byCompare);
      const readable: SeriesDeps = {
        ...deps,
        fetch: async (url, init) =>
          String(url).includes("engagement_series")
            ? new Response("null", { status: 200 })
            : deps.fetch(url, init),
      };

      const result = await load(both, readable);

      expect(result.status).toBe(200);
      expect(
        Object.keys((result.body as { series: object }).series).sort(),
      ).toEqual(["anonymous", "known", "pageviews", "sessions"]);
    });

    it("leaves the engagement trends out when they do not span the same days as the counts", async () => {
      const { deps } = fakeDeps(byCompare, () => [
        engagementDay("2026-11-15", [10, 10], "2026-11-08", [10, 10]),
        ...engagementByStart(),
      ]);

      const result = await load(both, deps);

      expect(
        Object.keys((result.body as { series: object }).series).sort(),
      ).toEqual(["anonymous", "known", "pageviews", "sessions"]);
    });

    it("fails as a whole when the counts fail, even if engagement answers", async () => {
      const { deps } = fakeDeps(() => undefined, engagementByStart);

      const result = await load(both, deps);

      expect(result).toEqual({
        status: 502,
        body: { error: "Upstream error" },
      });
    });

    it("passes hourly engagement on as the pipe pairs it", async () => {
      const { deps } = fakeDeps(
        () => [hourRow("2026-03-29 02:00:00", null, "2026-03-28 02:00:00", 1)],
        () => [
          {
            hour: null,
            label: "2026-03-29 02:00:00",
            session_count: null,
            bounce_rate_percent: null,
            avg_session_sec: null,
            previous_hour: null,
            previous_label: "2026-03-28 02:00:00",
            previous_session_count: 1,
            previous_bounce_rate_percent: 100,
            previous_avg_session_sec: 0,
          },
        ],
      );

      const result = await load(
        "grain=hour&tz=Europe%2FMadrid&date_from=2026-03-29&date_to=2026-03-29&compare=previous_period",
        deps,
      );

      expect(result.body).toMatchObject({
        series: {
          bounce_rate: [
            {
              label: "2026-03-29 02:00:00",
              current: null,
              previousLabel: "2026-03-28 02:00:00",
              previous: 100,
            },
          ],
        },
      });
    });
  });
});
