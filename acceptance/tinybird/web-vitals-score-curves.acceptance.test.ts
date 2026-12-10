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
  measurements: number;
};

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';

const AGENTS = { mobile: IPHONE, desktop: DESKTOP_CHROME } as const;

type Name = 'CLS' | 'FCP' | 'INP' | 'LCP' | 'TTFB';

const measured = (
  scope: Scope,
  name: Name,
  value: number,
  userAgent: string,
  times = 4
) =>
  Array.from({ length: times }, () =>
    createWebVitalEvent({
      ...scope,
      name,
      value,
      pathname: '/home',
      userAgent,
    })
  );

describe.concurrent(
  'real experience score: the scoring curve of each metric',
  () => {
    const env = inject('tinybird');

    it.each([
      { name: 'LCP', device: 'mobile', value: 2500, score: 90 },
      { name: 'LCP', device: 'mobile', value: 4000, score: 50 },
      { name: 'LCP', device: 'desktop', value: 1200, score: 90 },
      { name: 'LCP', device: 'desktop', value: 2400, score: 50 },
      { name: 'FCP', device: 'mobile', value: 1800, score: 90 },
      { name: 'FCP', device: 'mobile', value: 3000, score: 50 },
      { name: 'FCP', device: 'desktop', value: 934, score: 90 },
      { name: 'FCP', device: 'desktop', value: 1600, score: 50 },
      { name: 'CLS', device: 'mobile', value: 0.1, score: 90 },
      { name: 'CLS', device: 'desktop', value: 0.25, score: 50 },
      { name: 'INP', device: 'mobile', value: 200, score: 90 },
      { name: 'INP', device: 'desktop', value: 500, score: 50 },
      { name: 'TTFB', device: 'mobile', value: 800, score: 90 },
      { name: 'TTFB', device: 'desktop', value: 1800, score: 50 },
      { name: 'LCP', device: 'mobile', value: 1, score: 100 },
      { name: 'CLS', device: 'desktop', value: 0.001, score: 100 },
    ] as const)(
      'scores $name at $value on $device as $score',
      async ({ name, device, value, score }) => {
        const scope = createScope();
        await ingestEvents(env, measured(scope, name, value, AGENTS[device]));

        const rows = await waitForPipeRows<MetricRow>(
          env,
          'web_vitals_score_metrics',
          { days: 1, tenant_id: scope.tenantId, domain: scope.domain }
        );

        expect(rows).toContainEqual(
          expect.objectContaining({
            form_factor: device,
            metric_name: name,
            p75: value,
            score,
          })
        );
      }
    );

    it.each([
      { name: 'LCP', device: 'mobile', value: 29000 },
      { name: 'INP', device: 'desktop', value: 9000 },
      { name: 'CLS', device: 'mobile', value: 0.99 },
    ] as const)(
      'scores $name at $value on $device near zero',
      async ({ name, device, value }) => {
        const scope = createScope();
        await ingestEvents(env, measured(scope, name, value, AGENTS[device]));

        const rows = await waitForPipeRows<MetricRow>(
          env,
          'web_vitals_score_metrics',
          { days: 1, tenant_id: scope.tenantId, domain: scope.domain }
        );

        const row = rows.find(
          found => found.form_factor === device && found.metric_name === name
        );
        expect(row?.score).toBeGreaterThanOrEqual(0);
        expect(row?.score).toBeLessThanOrEqual(5);
      }
    );
  }
);
