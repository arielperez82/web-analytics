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

type BreakdownRow = {
  label: string;
  score: number | null;
  band: string | null;
  weight_covered: number;
  missing_metrics: string[];
  measurements: number;
};

type Name = 'CLS' | 'FCP' | 'INP' | 'LCP' | 'TTFB';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';
const DESKTOP_FIREFOX =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:120.0) Gecko/20100101 Firefox/120.0';

const AT_P10 = { INP: 200, LCP: 2500, CLS: 0.1, FCP: 1800, TTFB: 800 };
const AT_MEDIAN = { INP: 500, LCP: 4000, CLS: 0.25, FCP: 3000, TTFB: 1800 };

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

describe.concurrent(
  'real experience score by route, page, device, browser and country',
  () => {
    const env = inject('tinybird');
    const breakdown = (
      scope: Scope,
      params: Record<string, number | string>,
      minRows = 1
    ) =>
      waitForPipeRows<BreakdownRow>(
        env,
        'web_vitals_score_breakdown',
        { days: 1, tenant_id: scope.tenantId, domain: scope.domain, ...params },
        minRows
      );

    it('lists routes worst first with their scores and measurement counts', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...measurements(scope, AT_P10, { pathname: '/blog/a' }),
        ...measurements(scope, AT_MEDIAN, { pathname: '/shop/b' }),
      ]);

      const rows = await breakdown(scope, { dimension: 'route' }, 2);

      expect(rows).toEqual([
        expect.objectContaining({
          label: 'shop',
          score: 50,
          band: 'needs_improvement',
          measurements: 20,
          weight_covered: 100,
          missing_metrics: [],
        }),
        expect.objectContaining({ label: 'blog', score: 90, band: 'good' }),
      ]);
    });

    it('lists the best first when asked', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...measurements(scope, AT_P10, { pathname: '/blog/a' }),
        ...measurements(scope, AT_MEDIAN, { pathname: '/shop/b' }),
      ]);

      const rows = await breakdown(
        scope,
        { dimension: 'route', sort_order: 'desc' },
        2
      );

      expect(rows.map(row => row.label)).toEqual(['blog', 'shop']);
    });

    it('lists pages by their full path', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...measurements(scope, AT_P10, { pathname: '/blog/a' }),
        ...measurements(scope, AT_MEDIAN, { pathname: '/blog/b' }),
      ]);

      const rows = await breakdown(scope, { dimension: 'page' }, 2);

      expect(rows.map(row => [row.label, row.score])).toEqual([
        ['/blog/b', 50],
        ['/blog/a', 90],
      ]);
    });

    it('leaves out a metric measured fewer times than min_measurements, so a row without enough weight has no score', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...measurements(scope, AT_P10, { pathname: '/blog/a' }, 4),
        ...measurements(scope, AT_MEDIAN, { pathname: '/shop/b' }, 2),
      ]);

      const defaultCutOff = await breakdown(scope, { dimension: 'route' });
      const lowered = await breakdown(
        scope,
        { dimension: 'route', min_measurements: 2 },
        2
      );

      expect(defaultCutOff.map(row => row.label)).toEqual(['blog']);
      expect(lowered.map(row => row.label)).toEqual(['shop', 'blog']);
    });

    it('lists a row with too little measured last, with no score and the metrics it lacks', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...measurements(scope, AT_MEDIAN, { pathname: '/shop/b' }),
        ...measurements(scope, { LCP: 9000 }, { pathname: '/blog/a' }),
      ]);

      const rows = await breakdown(scope, { dimension: 'route' }, 2);

      expect(rows.map(row => row.label)).toEqual(['shop', 'blog']);
      expect(rows[1]).toEqual(
        expect.objectContaining({
          score: null,
          band: null,
          weight_covered: 25,
          missing_metrics: ['INP', 'CLS', 'FCP', 'TTFB'],
        })
      );
    });

    it('breaks down by device, browser and country', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...measurements(scope, AT_P10, {
          userAgent: IPHONE,
          location: 'ES',
        }),
        ...measurements(scope, AT_MEDIAN, {
          userAgent: DESKTOP_FIREFOX,
        }),
        ...measurements(scope, AT_MEDIAN, {
          userAgent: ANDROID_CHROME,
          location: 'FR',
        }),
      ]);

      const devices = await breakdown(scope, { dimension: 'device' }, 3);
      const browsers = await breakdown(scope, { dimension: 'browser' }, 3);
      const countries = await breakdown(scope, { dimension: 'country' }, 2);

      expect(
        devices.map(row => row.label).sort((a, b) => a.localeCompare(b))
      ).toEqual(['desktop', 'mobile-android', 'mobile-ios']);
      expect(
        browsers.map(row => row.label).sort((a, b) => a.localeCompare(b))
      ).toEqual(['chrome', 'firefox', 'safari']);
      expect(countries.map(row => [row.label, row.score])).toEqual([
        ['FR', 50],
        ['ES', 90],
      ]);
    });

    it('pages through the list', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...measurements(scope, AT_P10, { pathname: '/blog/a' }),
        ...measurements(scope, AT_MEDIAN, { pathname: '/shop/b' }),
      ]);

      const rows = await breakdown(
        scope,
        { dimension: 'route', limit: 1, skip: 1 },
        1
      );

      expect(rows.map(row => row.label)).toEqual(['blog']);
    });

    it('narrows to the measurements of one country', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...measurements(scope, AT_P10, { pathname: '/blog/a', location: 'ES' }),
        ...measurements(scope, AT_MEDIAN, {
          pathname: '/shop/b',
          location: 'FR',
        }),
      ]);

      const rows = await breakdown(scope, {
        dimension: 'route',
        location: 'ES',
      });

      expect(rows.map(row => row.label)).toEqual(['blog']);
    });

    it('refuses a dimension it does not know', async () => {
      const scope = createScope();

      await expect(
        pipeRows(env, 'web_vitals_score_breakdown', {
          days: 1,
          tenant_id: scope.tenantId,
          dimension: 'planet',
        })
      ).rejects.toThrow(/dimension must be one of/);
    });
  }
);
