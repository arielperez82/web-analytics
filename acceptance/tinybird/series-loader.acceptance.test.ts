import { describe, expect, inject, it } from 'vitest';

import { proxyEndpoint } from '../../apps/dashboard/src/lib/endpoint-proxy';
import { loadSeries } from '../../apps/dashboard/src/lib/series-loader';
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
    fetch: (url: string, init?: RequestInit) => fetch(url, init),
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
