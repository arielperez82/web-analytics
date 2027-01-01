import { describe, expect, inject, it } from 'vitest';

import { proxyEndpoint } from '../../apps/dashboard/src/lib/endpoint-proxy';
import { loadSeries } from '../../apps/dashboard/src/lib/series-loader';
import { workspaceFilters } from '../../apps/dashboard/src/lib/workspace-filters';
import {
  createPageHitEvent,
  createScope,
} from '../../testing/tinybird/helpers/factories';
import {
  ingestEvents,
  queryPipe,
} from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Point = {
  label: string;
  current: number;
  previousLabel: string | null;
  previous: number | null;
};

describe.concurrent('series loader in front of Tinybird', () => {
  const env = inject('tinybird');
  const deps = {
    tinybird: env,
    filtersOf: workspaceFilters,
    fetch: (url: string, init?: RequestInit) => fetch(url, init),
    now: () => new Date(),
  };

  const hit = (
    scope: ReturnType<typeof createScope>,
    day: string,
    visitorId: string
  ) =>
    createPageHitEvent({
      ...scope,
      pathname: '/a',
      visitorId,
      idMode: 'persistent',
      now: new Date(`${day}T12:00:00Z`),
    });

  it('pairs a range with the range it is compared with, quiet days included', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, '2026-11-16', 'v-1'),
      hit(scope, '2026-11-16', 'v-2'),
      hit(scope, '2026-11-09', 'v-3'),
    ]);

    const read = async () => {
      const result = await loadSeries(
        {
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            date_from: '2026-11-16',
            date_to: '2026-11-17',
            compare: 'previous_week',
          }),
        },
        deps
      );
      expect(result.status).toBe(200);
      return (result.body as { series: { pageviews: readonly Point[] } }).series
        .pageviews;
    };

    const points = await waitForRow(read, data =>
      data.some(point => point.current > 0)
    );

    expect(points).toEqual([
      {
        label: '2026-11-16',
        current: 2,
        previousLabel: '2026-11-09',
        previous: 1,
      },
      {
        label: '2026-11-17',
        current: 0,
        previousLabel: '2026-11-10',
        previous: 0,
      },
    ]);
  });

  describe('compares days as compared_window works them out', () => {
    type Case = readonly [
      string,
      string,
      readonly [string, string, string],
      readonly [string, string, string],
    ];

    const MONTH_END: readonly [string, string, string] = [
      '2026-03-29',
      '2026-03-30',
      '2026-03-31',
    ];

    const LEAP_DAY: readonly [string, string, string] = [
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ];

    const CASES: readonly Case[] = [
      [
        'previous_period',
        'UTC',
        MONTH_END,
        ['2026-03-26', '2026-03-27', '2026-03-28'],
      ],
      [
        'previous_week',
        'UTC',
        MONTH_END,
        ['2026-03-22', '2026-03-23', '2026-03-24'],
      ],
      [
        'previous_month',
        'UTC',
        MONTH_END,
        ['2026-02-28', '2026-03-01', '2026-03-02'],
      ],
      [
        'previous_year',
        'UTC',
        MONTH_END,
        ['2025-03-29', '2025-03-30', '2025-03-31'],
      ],
      [
        'previous_period',
        'America/New_York',
        LEAP_DAY,
        ['2028-02-25', '2028-02-26', '2028-02-27'],
      ],
      [
        'previous_week',
        'America/New_York',
        LEAP_DAY,
        ['2028-02-21', '2028-02-22', '2028-02-23'],
      ],
      [
        'previous_month',
        'America/New_York',
        LEAP_DAY,
        ['2028-01-28', '2028-01-29', '2028-01-30'],
      ],
      [
        'previous_year',
        'America/New_York',
        LEAP_DAY,
        ['2027-02-28', '2027-03-01', '2027-03-02'],
      ],
    ];

    it.each(CASES)(
      '%s in %s pairs each day with its counterpart',
      async (compare, tz, current, previous) => {
        const scope = createScope();
        await ingestEvents(env, [
          hit(scope, current[0], 'v-1'),
          hit(scope, current[0], 'v-2'),
          hit(scope, previous[0], 'v-3'),
        ]);
        const range = {
          date_from: current[0],
          date_to: current[2],
          tz,
          compare,
        };

        const read = async () => {
          const result = await loadSeries(
            {
              authenticated: true,
              query: new URLSearchParams({
                tenant_id: scope.tenantId,
                domain: scope.domain,
                ...range,
              }),
            },
            deps
          );
          expect(result.status).toBe(200);
          return (result.body as { series: { pageviews: readonly Point[] } })
            .series.pageviews;
        };

        const points = await waitForRow(read, data =>
          data.some(point => point.current > 0)
        );
        const {
          data: [window],
        } = await queryPipe<{ previous_from: string; previous_to: string }>(
          env,
          'compared_window',
          range
        );

        expect(points).toEqual([
          {
            label: current[0],
            current: 2,
            previousLabel: previous[0],
            previous: 1,
          },
          {
            label: current[1],
            current: 0,
            previousLabel: previous[1],
            previous: 0,
          },
          {
            label: current[2],
            current: 0,
            previousLabel: previous[2],
            previous: 0,
          },
        ]);
        expect([window?.previous_from, window?.previous_to]).toEqual([
          previous[0],
          previous[2],
        ]);
      }
    );
  });

  describe('in hours', () => {
    type HourPoint = {
      label: string;
      current: number | null;
      previousLabel: string | null;
      previous: number | null;
    };

    const HOUR_MS = 3_600_000;

    const loadHours = async (
      scope: ReturnType<typeof createScope>,
      params: Readonly<Record<string, string>>,
      clock: () => Date = deps.now
    ) => {
      const result = await loadSeries(
        {
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            grain: 'hour',
            ...params,
          }),
        },
        { ...deps, now: clock }
      );
      expect(result.status).toBe(200);
      return (result.body as { series: { pageviews: readonly HourPoint[] } })
        .series.pageviews;
    };

    const hitAt = (scope: ReturnType<typeof createScope>, at: Date) =>
      createPageHitEvent({
        ...scope,
        pathname: '/a',
        visitorId: 'v-1',
        idMode: 'persistent',
        now: new Date(at.getTime() + 60_000),
      });

    const utcLabel = (at: number) =>
      new Date(at).toISOString().slice(0, 19).replace('T', ' ');

    it('closes an open window at the end of the current hour and compares the window that ends where it starts', async () => {
      const scope = createScope();
      const hour = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
      const from = hour - 23 * HOUR_MS;
      const halfPast = () => new Date(hour + HOUR_MS / 2);
      await ingestEvents(env, [
        hitAt(scope, new Date(hour)),
        hitAt(scope, new Date(hour - 24 * HOUR_MS)),
      ]);

      const points = await waitForRow(
        () =>
          loadHours(
            scope,
            {
              tz: 'UTC',
              from_at: `${new Date(from).toISOString().slice(0, 19)}Z`,
              compare: 'previous_period',
            },
            halfPast
          ),
        data => data.some(point => (point.current ?? 0) > 0)
      );

      expect(points).toHaveLength(24);
      expect(points.at(-1)?.previousLabel).toBe(utcLabel(from - HOUR_MS));
      expect(
        points.find(point => point.label === utcLabel(hour))
      ).toMatchObject({
        current: 1,
        previousLabel: utcLabel(hour - 24 * HOUR_MS),
        previous: 1,
      });
    });

    it('cuts a day in a half-hour zone into its local hours', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitAt(scope, new Date('2026-11-17T00:10:00Z')),
        hitAt(scope, new Date('2026-11-16T00:10:00Z')),
      ]);

      const points = await waitForRow(
        () =>
          loadHours(scope, {
            tz: 'Asia/Kolkata',
            date_from: '2026-11-17',
            date_to: '2026-11-17',
            compare: 'previous_period',
          }),
        data => data.some(point => (point.current ?? 0) > 0)
      );

      expect(points).toHaveLength(24);
      expect(points[0]).toMatchObject({
        label: '2026-11-17 00:00:00',
        previousLabel: '2026-11-16 00:00:00',
      });
      expect(points[5]).toEqual({
        label: '2026-11-17 05:00:00',
        current: 1,
        previousLabel: '2026-11-16 05:00:00',
        previous: 1,
      });
    });

    it('cuts a longer range into four-hour buckets on the local clock', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitAt(scope, new Date('2026-11-10T10:00:00Z'))]);

      const points = await waitForRow(
        () =>
          loadHours(scope, {
            tz: 'America/New_York',
            date_from: '2026-11-10',
            date_to: '2026-11-18',
          }),
        data => data.some(point => (point.current ?? 0) > 0)
      );

      expect(points).toHaveLength(54);
      expect(points.slice(0, 3)).toEqual([
        {
          label: '2026-11-10 00:00:00',
          current: 0,
          previousLabel: null,
          previous: null,
        },
        {
          label: '2026-11-10 04:00:00',
          current: 1,
          previousLabel: null,
          previous: null,
        },
        {
          label: '2026-11-10 08:00:00',
          current: 0,
          previousLabel: null,
          previous: null,
        },
      ]);
    });
  });

  it('passes on the refusal of an exact window on days, in the words of the pipe', async () => {
    const scope = createScope();

    const result = await loadSeries(
      {
        authenticated: true,
        query: new URLSearchParams({
          tenant_id: scope.tenantId,
          grain: 'day',
          from_at: '2026-11-16T00:00:00Z',
          to_at: '2026-11-17T00:00:00Z',
        }),
      },
      deps
    );

    expect(result).toEqual({
      status: 400,
      body: {
        error:
          'A daily series is read in whole days: give date_from and date_to, not from_at or to_at',
      },
    });
  });

  it('starts all time at the first day with data instead of the epoch', async () => {
    const scope = createScope();
    await ingestEvents(env, [hit(scope, '2026-11-09', 'v-1')]);

    const read = async () => {
      const result = await proxyEndpoint(
        {
          name: 'daily_series',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            date_from: '1970-01-01',
            date_to: '2026-11-10',
          }),
        },
        deps
      );
      expect(result.status).toBe(200);
      return (
        result.body as {
          data: readonly { date: string; value: number | string }[];
        }
      ).data;
    };

    const rows = await waitForRow(read, data =>
      data.some(row => Number(row.value) > 0)
    );

    expect(rows.map(row => [row.date, Number(row.value)])).toEqual([
      ['2026-11-09', 1],
      ['2026-11-10', 0],
    ]);
  });
});
