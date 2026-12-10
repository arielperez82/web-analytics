import { describe, expect, inject, it } from 'vitest';

import {
  createScope,
  createWebVitalEvent,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import {
  pipeRows,
  waitForPipeRows,
} from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';

type ScoreRow = {
  form_factor: string;
  score: number | null;
  band: string | null;
  previous_score: number | null;
  score_change: number | null;
  weight_covered: number;
  missing_metrics: string[];
  measurements: number;
};

type Name = 'CLS' | 'FCP' | 'INP' | 'LCP' | 'TTFB';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';

const AT_P10 = { INP: 200, LCP: 2500, CLS: 0.1, FCP: 1800, TTFB: 800 };
const AT_MEDIAN = { INP: 500, LCP: 4000, CLS: 0.25, FCP: 3000, TTFB: 1800 };
const DESKTOP_AT_P10 = { INP: 200, LCP: 1200, CLS: 0.1, FCP: 934, TTFB: 800 };

type Values = Partial<Record<Name, number>>;

const measurements = (
  scope: Scope,
  values: Values,
  extra: Partial<Parameters<typeof createWebVitalEvent>[0]> = {},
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
        ...extra,
      })
    )
  );

describe.concurrent('real experience score', () => {
  const env = inject('tinybird');
  const scoreOf = async (
    scope: Scope,
    params: Record<string, number | string> = {}
  ) =>
    waitForPipeRows<ScoreRow>(env, 'web_vitals_score', {
      days: 1,
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...params,
    });
  const overall = (rows: readonly ScoreRow[], factor = 'all') =>
    rows.find(row => row.form_factor === factor);

  it('is 90 and good when every metric sits at its p10 point', async () => {
    const scope = createScope();
    await ingestEvents(env, measurements(scope, AT_P10));

    const rows = await scoreOf(scope);

    expect(overall(rows)).toEqual(
      expect.objectContaining({
        score: 90,
        band: 'good',
        weight_covered: 100,
        missing_metrics: [],
        measurements: 20,
      })
    );
  });

  it('is 50 and needs improvement when every metric sits at its median', async () => {
    const scope = createScope();
    await ingestEvents(env, measurements(scope, AT_MEDIAN));

    const rows = await scoreOf(scope);

    expect(overall(rows)).toEqual(
      expect.objectContaining({ score: 50, band: 'needs_improvement' })
    );
  });

  it.each([
    {
      case: 'LCP at its median, the rest at p10',
      values: { ...AT_P10, LCP: AT_MEDIAN.LCP },
      score: 80,
    },
    {
      case: 'INP at its median, the rest at p10',
      values: { ...AT_P10, INP: AT_MEDIAN.INP },
      score: 78,
    },
    {
      case: 'FCP at its median, the rest at p10',
      values: { ...AT_P10, FCP: AT_MEDIAN.FCP },
      score: 86,
    },
    {
      case: 'TTFB at its median, the rest at p10',
      values: { ...AT_P10, TTFB: AT_MEDIAN.TTFB },
      score: 86,
    },
    {
      case: 'CLS at its median, the rest at p10',
      values: { ...AT_P10, CLS: AT_MEDIAN.CLS },
      score: 80,
    },
  ])('weighs the metrics: $case is $score', async ({ values, score }) => {
    const scope = createScope();
    await ingestEvents(env, measurements(scope, values));

    expect(overall(await scoreOf(scope))?.score).toBe(score);
  });

  it('is poor below 50', async () => {
    const scope = createScope();
    await ingestEvents(
      env,
      measurements(scope, {
        INP: 9000,
        LCP: 25000,
        CLS: 0.9,
        FCP: 20000,
        TTFB: 20000,
      })
    );

    expect(overall(await scoreOf(scope))).toEqual(
      expect.objectContaining({ band: 'poor', score: expect.any(Number) })
    );
    expect(overall(await scoreOf(scope))?.score).toBeLessThan(5);
  });

  it('scores over the metrics measured when they carry at least 60 of the 100 weight, and names the missing ones', async () => {
    const scope = createScope();
    await ingestEvents(
      env,
      measurements(scope, { LCP: 4000, CLS: 0.1, FCP: 1800 })
    );

    expect(overall(await scoreOf(scope))).toEqual(
      expect.objectContaining({
        score: 73,
        weight_covered: 60,
        missing_metrics: ['INP', 'TTFB'],
      })
    );
  });

  it('has no score when less than 60 of the weight was measured, and names what is missing', async () => {
    const scope = createScope();
    await ingestEvents(env, measurements(scope, { LCP: 2500, CLS: 0.1 }));

    expect(overall(await scoreOf(scope))).toEqual(
      expect.objectContaining({
        score: null,
        band: null,
        weight_covered: 50,
        missing_metrics: ['INP', 'FCP', 'TTFB'],
      })
    );
  });

  it('answers with an empty score, every metric missing, when nothing was measured', async () => {
    const scope = createScope();

    const rows = await pipeRows<ScoreRow>(env, 'web_vitals_score', {
      days: 1,
      tenant_id: scope.tenantId,
      domain: scope.domain,
    });

    expect(rows).toEqual([
      expect.objectContaining({
        form_factor: 'all',
        score: null,
        weight_covered: 0,
        measurements: 0,
        missing_metrics: ['INP', 'LCP', 'CLS', 'FCP', 'TTFB'],
      }),
    ]);
  });

  it('scores mobile and desktop visitors each on their own curve', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...measurements(scope, AT_P10, { userAgent: IPHONE }),
      ...measurements(scope, AT_P10, { userAgent: DESKTOP_CHROME }),
    ]);

    const rows = await scoreOf(scope);

    expect(overall(rows, 'mobile')?.score).toBe(90);
    expect(overall(rows, 'desktop')?.score).toBe(74);
    expect(overall(rows, 'desktop')?.band).toBe('needs_improvement');
  });

  it('scores desktop visitors 90 at the desktop p10 points', async () => {
    const scope = createScope();
    await ingestEvents(
      env,
      measurements(scope, DESKTOP_AT_P10, { userAgent: DESKTOP_CHROME })
    );

    expect(overall(await scoreOf(scope), 'desktop')?.score).toBe(90);
  });

  it('mixes the device classes per metric, weighted by the measurements of each', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...measurements(scope, AT_MEDIAN, { userAgent: IPHONE }, 3),
      ...measurements(scope, DESKTOP_AT_P10, { userAgent: DESKTOP_CHROME }, 1),
    ]);

    const rows = await scoreOf(scope);

    expect(overall(rows, 'mobile')?.score).toBe(50);
    expect(overall(rows, 'desktop')?.score).toBe(90);
    expect(overall(rows)?.score).toBe(60);
  });

  it('narrows to the measurements of one country', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...measurements(scope, AT_P10, { location: 'ES' }),
      ...measurements(scope, AT_MEDIAN, { location: 'FR' }),
    ]);

    expect(overall(await scoreOf(scope, { location: 'ES' }))?.score).toBe(90);
    expect(overall(await scoreOf(scope, { location: 'FR' }))?.score).toBe(50);
  });

  it('narrows to the measurements of one page', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...measurements(scope, AT_P10, { pathname: '/fast' }),
      ...measurements(scope, AT_MEDIAN, { pathname: '/slow' }),
    ]);

    expect(overall(await scoreOf(scope, { page: '/slow' }))?.score).toBe(50);
  });
});

const ONE_MINUTE_MS = 60 * 1000;
const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;

const instantOf = (date: Date): string => `${date.toISOString().slice(0, 19)}Z`;

const twoHourWindow = () => {
  const end = new Date(
    Math.floor(Date.now() / ONE_HOUR_MS) * ONE_HOUR_MS - ONE_HOUR_MS
  );
  const start = new Date(end.getTime() - 2 * ONE_HOUR_MS);
  const before = new Date(start.getTime() - 2 * ONE_HOUR_MS);
  const inside = (from: Date) => new Date(from.getTime() + 31 * ONE_MINUTE_MS);
  return {
    params: {
      from_at: instantOf(start),
      to_at: instantOf(end),
      compare_from_at: instantOf(before),
      compare_to_at: instantOf(start),
      include_previous_period: 'true',
    },
    duringIt: inside(start),
    justBeforeIt: inside(before),
  };
};

describe.concurrent('real experience score against the period before', () => {
  const env = inject('tinybird');
  const compared = (scope: Scope, params: Record<string, number | string>) =>
    waitForPipeRows<ScoreRow>(env, 'web_vitals_score', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...params,
    });

  it('gives the previous score and the change in points', async () => {
    const scope = createScope();
    const window = twoHourWindow();
    await ingestEvents(env, [
      ...measurements(scope, AT_P10, { now: window.duringIt }),
      ...measurements(scope, AT_MEDIAN, { now: window.justBeforeIt }),
    ]);

    const rows = await compared(scope, window.params);

    expect(rows.find(row => row.form_factor === 'all')).toEqual(
      expect.objectContaining({
        score: 90,
        previous_score: 50,
        score_change: 40,
      })
    );
  });

  it('has a negative change when the score fell', async () => {
    const scope = createScope();
    const window = twoHourWindow();
    await ingestEvents(env, [
      ...measurements(scope, AT_MEDIAN, { now: window.duringIt }),
      ...measurements(scope, AT_P10, { now: window.justBeforeIt }),
    ]);

    const rows = await compared(scope, window.params);

    expect(rows.find(row => row.form_factor === 'all')?.score_change).toBe(-40);
  });

  it('has no previous score and no change when the period before had no measurements', async () => {
    const scope = createScope();
    const window = twoHourWindow();
    await ingestEvents(
      env,
      measurements(scope, AT_P10, { now: window.duringIt })
    );

    const rows = await compared(scope, window.params);

    expect(rows.find(row => row.form_factor === 'all')).toEqual(
      expect.objectContaining({
        score: 90,
        previous_score: null,
        score_change: null,
      })
    );
  });

  it('has no previous score without asking to compare', async () => {
    const scope = createScope();
    const window = twoHourWindow();
    await ingestEvents(env, [
      ...measurements(scope, AT_P10, { now: window.duringIt }),
      ...measurements(scope, AT_MEDIAN, { now: window.justBeforeIt }),
    ]);

    const rows = await compared(scope, {
      ...window.params,
      include_previous_period: 'false',
    });

    expect(rows.find(row => row.form_factor === 'all')).toEqual(
      expect.objectContaining({ score: 90, previous_score: null })
    );
  });
});
