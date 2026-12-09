import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
} from '../../testing/tinybird/helpers/factories';
import {
  pipeRows,
  waitForPipeRows,
} from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';

const CHROME_DESKTOP = 'Mozilla/5.0 (Macintosh) Chrome/120';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone) Safari';

type Scope = ReturnType<typeof createScope>;
type Row = Record<string, number | string>;

describe.concurrent('cross-filters', () => {
  const env = inject('tinybird');

  const seedTwoVisitors = async (scope: Scope) => {
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/from-us',
        location: 'US',
        userAgent: CHROME_DESKTOP,
        referrer: 'https://google.com/',
      }),
      createPageHitEvent({
        ...scope,
        pathname: '/from-de',
        location: 'DE',
        userAgent: SAFARI_IPHONE,
        referrer: 'https://news.ycombinator.com/',
      }),
    ]);
  };

  const filtered = async (
    pipe: string,
    scope: Scope,
    filter: Record<string, string>,
    column: string
  ) => {
    await waitForPipeRows<Row>(
      env,
      pipe,
      { tenant_id: scope.tenantId, domain: scope.domain },
      2
    );
    const rows = await pipeRows<Row>(env, pipe, {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...filter,
    });
    return rows
      .map(row => String(row[column]))
      .sort((a, b) => a.localeCompare(b));
  };

  describe('top_pages', () => {
    it('keeps only pages visited from the given location', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered('top_pages', scope, { location: 'US' }, 'pathname')
      ).toEqual(['/from-us']);
    });

    it('keeps only pages visited on the given device', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered('top_pages', scope, { device: 'mobile-ios' }, 'pathname')
      ).toEqual(['/from-de']);
    });

    it('keeps only pages visited with the given browser', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered('top_pages', scope, { browser: 'chrome' }, 'pathname')
      ).toEqual(['/from-us']);
    });

    it('combines filters with AND', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered(
          'top_pages',
          scope,
          { location: 'US', device: 'mobile-ios' },
          'pathname'
        )
      ).toEqual([]);
    });
  });
  describe('the other top-N endpoints', () => {
    it('top_sources keeps only referrers of the given location', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered('top_sources', scope, { location: 'US' }, 'referrer')
      ).toEqual(['google.com']);
    });

    it('top_locations keeps only locations seen on the given device', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered(
          'top_locations',
          scope,
          { device: 'mobile-ios' },
          'location'
        )
      ).toEqual(['DE']);
    });

    it('top_devices keeps only devices seen in the given location', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered('top_devices', scope, { location: 'US' }, 'device')
      ).toEqual(['desktop']);
    });

    it('channels keeps only the channels of visits from the given location, device and browser', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered(
          'channels',
          scope,
          { location: 'DE', device: 'mobile-ios', browser: 'safari' },
          'channel'
        )
      ).toEqual(['Social']);
    });

    it('top_browsers keeps only browsers seen in the given location', async () => {
      const scope = createScope();
      await seedTwoVisitors(scope);

      expect(
        await filtered('top_browsers', scope, { location: 'DE' }, 'browser')
      ).toEqual(['safari']);
    });
  });
  describe('a value holding a percent sign', () => {
    const sessionsIn = async (scope: Scope, filter: Record<string, string>) => {
      const rows = await pipeRows<Row>(env, 'visitor_counts', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        ...filter,
      });
      return Number(rows[0]?.sessions ?? 0);
    };

    it('keeps the visits from a location written with one', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        createPageHitEvent({ ...scope, pathname: '/', location: 'A%B' }),
        createPageHitEvent({ ...scope, pathname: '/', location: 'AB' }),
      ]);
      await waitForPipeRows<Row>(
        env,
        'top_locations',
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
        },
        2
      );

      expect(await sessionsIn(scope, { location: 'A%B' })).toBe(1);
    });

    it('keeps the visits to a domain written with one', async () => {
      const scope = {
        ...createScope(),
        domain: `${crypto.randomUUID()}%41.example`,
      };
      await ingestEvents(env, [
        createPageHitEvent({ ...scope, pathname: '/' }),
      ]);
      await waitForPipeRows<Row>(env, 'top_pages', {
        tenant_id: scope.tenantId,
      });

      expect(await sessionsIn(scope, {})).toBe(1);
    });
  });
});
