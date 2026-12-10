import { describe, expect, inject, it } from 'vitest';

import {
  createScope,
  createWebVitalEvent,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { waitForPipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';

type SeriesRow = {
  label: string;
  score: number | null;
  weight_covered: number;
  measurements: number;
};

type Name = 'CLS' | 'FCP' | 'INP' | 'LCP' | 'TTFB';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';

const AT_P10 = { INP: 200, LCP: 2500, CLS: 0.1, FCP: 1800, TTFB: 800 };
const AT_MEDIAN = { INP: 500, LCP: 4000, CLS: 0.25, FCP: 3000, TTFB: 1800 };

const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;

const measurements = (
  scope: Scope,
  values: Partial<Record<Name, number>>,
  now: Date,
  times = 4
) =>
  Object.entries(values).flatMap(([name, value]) =>
    Array.from({ length: times }, () =>
      createWebVitalEvent({
        ...scope,
        name: name as Name,
        value,
        pathname: '/home',
        userAgent: IPHONE,
        now,
      })
    )
  );

const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

const noonDaysAgo = (days: number): Date => {
  const today = new Date(`${dayOf(new Date())}T12:00:00Z`);
  return new Date(today.getTime() - days * ONE_DAY_MS);
};

describe.concurrent('real experience score over time', () => {
  const env = inject('tinybird');
  const series = (
    scope: Scope,
    params: Record<string, number | string>,
    minRows = 1
  ) =>
    waitForPipeRows<SeriesRow>(
      env,
      'web_vitals_score_series',
      { tenant_id: scope.tenantId, domain: scope.domain, ...params },
      minRows
    );

  it('gives the score of each day, oldest first', async () => {
    const scope = createScope();
    const earlier = noonDaysAgo(3);
    const later = noonDaysAgo(2);
    await ingestEvents(env, [
      ...measurements(scope, AT_MEDIAN, earlier),
      ...measurements(scope, AT_P10, later),
    ]);

    const rows = await series(
      scope,
      { grain: 'day', date_from: dayOf(earlier), date_to: dayOf(later) },
      2
    );

    expect(rows).toEqual([
      expect.objectContaining({
        label: dayOf(earlier),
        score: 50,
        measurements: 20,
      }),
      expect.objectContaining({ label: dayOf(later), score: 90 }),
    ]);
  });

  it('gives the score of each hour of an exact window', async () => {
    const scope = createScope();
    const start = new Date(
      Math.floor(Date.now() / ONE_HOUR_MS) * ONE_HOUR_MS - 3 * ONE_HOUR_MS
    );
    const firstHour = new Date(start.getTime() + 31 * 60 * 1000);
    const secondHour = new Date(firstHour.getTime() + ONE_HOUR_MS);
    await ingestEvents(env, [
      ...measurements(scope, AT_P10, firstHour),
      ...measurements(scope, AT_MEDIAN, secondHour),
    ]);

    const rows = await series(
      scope,
      {
        grain: 'hour',
        from_at: `${start.toISOString().slice(0, 19)}Z`,
        to_at: `${new Date(start.getTime() + 2 * ONE_HOUR_MS).toISOString().slice(0, 19)}Z`,
      },
      2
    );

    expect(rows.map(row => row.score)).toEqual([90, 50]);
    expect(rows[0].label).toBe(
      `${start.toISOString().slice(0, 13).replace('T', ' ')}:00:00`
    );
  });

  it('has no score for a day that measured too little of the weight, but lists it', async () => {
    const scope = createScope();
    const day = noonDaysAgo(2);
    await ingestEvents(env, measurements(scope, { LCP: 2500 }, day));

    const rows = await series(scope, {
      grain: 'day',
      date_from: dayOf(day),
      date_to: dayOf(day),
    });

    expect(rows).toEqual([
      expect.objectContaining({
        label: dayOf(day),
        score: null,
        weight_covered: 25,
      }),
    ]);
  });

  it('narrows to the measurements of one country', async () => {
    const scope = createScope();
    const day = noonDaysAgo(2);
    await ingestEvents(env, [
      ...Object.entries(AT_P10).flatMap(([name, value]) =>
        Array.from({ length: 4 }, () =>
          createWebVitalEvent({
            ...scope,
            name: name as Name,
            value,
            pathname: '/home',
            userAgent: IPHONE,
            location: 'ES',
            now: day,
          })
        )
      ),
      ...measurements(scope, AT_MEDIAN, day),
    ]);

    const rows = await series(scope, {
      grain: 'day',
      date_from: dayOf(day),
      date_to: dayOf(day),
      location: 'ES',
    });

    expect(rows.map(row => row.score)).toEqual([90]);
  });
});
