import { describe, expect, inject, it } from 'vitest';

import {
  createScope,
  createWebVitalEvent,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { waitForPipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';

type MetricRow = {
  form_factor: string;
  metric_name: string;
  p75: number;
  score: number;
  weight: number;
  units: string;
  band: string;
  measurements: number;
  good_percent: number;
  needs_improvement_percent: number;
  poor_percent: number;
  previous_p75: number | null;
  previous_score: number | null;
  score_change: number | null;
  p75_change: number | null;
};

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';

const lcp = (
  scope: Scope,
  value: number,
  extra: Partial<Parameters<typeof createWebVitalEvent>[0]> = {}
) =>
  createWebVitalEvent({
    ...scope,
    name: 'LCP',
    value,
    pathname: '/home',
    userAgent: IPHONE,
    ...extra,
  });

describe.concurrent('real experience score per metric', () => {
  const env = inject('tinybird');
  const metrics = (
    scope: Scope,
    params: Record<string, number | string> = {}
  ) =>
    waitForPipeRows<MetricRow>(env, 'web_vitals_score_metrics', {
      days: 1,
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...params,
    });
  const of = (rows: readonly MetricRow[], factor: string, name = 'LCP') =>
    rows.find(row => row.form_factor === factor && row.metric_name === name);

  it('splits the measurements into good, needs improvement and poor by the Core Web Vitals thresholds', async () => {
    const scope = createScope();
    await ingestEvents(
      env,
      [1000, 2500, 3000, 3500, 4000, 4001, 9000, 9000].map(value =>
        lcp(scope, value)
      )
    );

    const row = of(await metrics(scope), 'all');

    expect(row).toEqual(
      expect.objectContaining({
        measurements: 8,
        good_percent: 25,
        needs_improvement_percent: 37.5,
        poor_percent: 37.5,
      })
    );
  });

  it('gives each metric its weight', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      lcp(scope, 2500),
      createWebVitalEvent({
        ...scope,
        name: 'INP',
        value: 200,
        pathname: '/home',
      }),
    ]);

    const rows = await metrics(scope);

    expect(of(rows, 'all', 'LCP')?.weight).toBe(25);
    expect(of(rows, 'all', 'INP')?.weight).toBe(30);
  });

  it.each([
    { value: 2500, band: 'good' },
    { value: 4000, band: 'needs_improvement' },
    { value: 9000, band: 'poor' },
  ])(
    'puts a metric scoring as LCP at $value in the band $band',
    async ({ value, band }) => {
      const scope = createScope();
      await ingestEvents(env, [lcp(scope, value)]);

      expect(of(await metrics(scope), 'all')?.band).toBe(band);
    }
  );

  it('names the unit of each metric', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      lcp(scope, 2500),
      createWebVitalEvent({
        ...scope,
        name: 'CLS',
        value: 0.1,
        pathname: '/home',
      }),
    ]);

    const rows = await metrics(scope);

    expect(of(rows, 'all', 'LCP')?.units).toBe('ms');
    expect(of(rows, 'all', 'CLS')?.units).toBe('score');
  });

  it('reads the p75 of all visitors, and of each device class, separately', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...Array.from({ length: 3 }, () => lcp(scope, 1000)),
      ...Array.from({ length: 3 }, () =>
        lcp(scope, 5000, { userAgent: DESKTOP_CHROME })
      ),
    ]);

    const rows = await metrics(scope);

    expect(of(rows, 'mobile')?.p75).toBe(1000);
    expect(of(rows, 'desktop')?.p75).toBe(5000);
    expect(of(rows, 'all')?.measurements).toBe(6);
  });
});
