import { describe, expect, inject, it } from 'vitest';

import {
  createCustomEvent,
  createPageHitEvent,
  createScope,
  createWebVitalEvent,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Row = Record<string, number | string | null>;

const DAY_MS = 86_400_000;
const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * DAY_MS);
const dayOf = (days: number): string =>
  new Date(daysFromNow(days).getTime() - 60_000).toISOString().slice(0, 10);

describe.concurrent('a page in context', () => {
  const env = inject('tinybird');

  const visit = (
    scope: Scope,
    pages: readonly string[],
    visitor: {
      readonly visitorId?: string;
      readonly idMode?: string;
      readonly now?: Date;
    } = {}
  ) => {
    const sessionId = crypto.randomUUID();
    return pages.map((pathname, index) =>
      createPageHitEvent({
        ...scope,
        ...visitor,
        pathname,
        sessionId,
        offsetSeconds: index * 10,
      })
    );
  };

  const seedViewsOfPricing = (scope: Scope) =>
    ingestEvents(env, [
      ...visit(scope, ['/pricing', '/other', '/pricing']),
      ...visit(scope, ['/pricing/']),
      ...visit(scope, ['/other', '/home']),
      ...visit(scope, ['/pricing'], { now: daysFromNow(-1) }),
    ]);

  /**
   * Today /p is the entry of four sessions, one of which bounced, and five sessions viewed it, three of which ended
   * there; yesterday it was the entry of two, one of which bounced, and three viewed it, two of which ended there,
   * one of them a session that went on into today.
   */
  const seedEdgesOfP = (scope: Scope) => {
    const yesterday = daysFromNow(-1);
    const engaged = crypto.randomUUID();
    const crossing = crypto.randomUUID();
    return ingestEvents(env, [
      ...visit(scope, ['/p', '/p']),
      createPageHitEvent({ ...scope, pathname: '/p', sessionId: engaged }),
      createCustomEvent({ ...scope, action: 'signup', sessionId: engaged }),
      ...visit(scope, ['/x', '/p', '/y']),
      ...visit(scope, ['/p']),
      ...visit(scope, ['/p/', '/z']),
      ...visit(scope, ['/p'], { now: yesterday }),
      ...visit(scope, ['/p', '/q'], { now: yesterday }),
      createPageHitEvent({
        ...scope,
        pathname: '/x',
        sessionId: crossing,
        now: yesterday,
      }),
      createPageHitEvent({ ...scope, pathname: '/p', sessionId: crossing }),
    ]);
  };

  const compared = {
    date_from: dayOf(0),
    date_to: dayOf(0),
    compare: 'previous_period',
  };

  const rates = (source: Row | undefined, rate: string) => [
    Number(source?.[`${rate}_percent`]),
    Number(source?.[`previous_${rate}_percent`]),
  ];

  const seriesRow = async (
    pipe: string,
    scope: Scope,
    params: Readonly<Record<string, string>>
  ): Promise<Row | undefined> => {
    await firstRow(
      pipe,
      scope,
      { date_from: dayOf(0), date_to: dayOf(0), ...params },
      row => Number(row.pageviews) === 6
    );
    return firstRow(
      pipe,
      scope,
      { date_from: dayOf(0), date_to: dayOf(0), page: '/pricing', ...params },
      () => true
    );
  };

  const firstRow = async (
    pipe: string,
    scope: Scope,
    params: Readonly<Record<string, string>>,
    ready: (row: Row) => boolean
  ): Promise<Row | undefined> =>
    (
      await waitForRow(
        () =>
          pipeRows<Row>(env, pipe, {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            ...params,
          }),
        rows => rows[0] !== undefined && ready(rows[0])
      )
    )[0];

  describe('visitor_counts', () => {
    it('counts the sessions and visitors that viewed the page, a trailing slash ignored', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...visit(scope, ['/pricing', '/other'], {
          visitorId: 'known-1',
          idMode: 'persistent',
        }),
        ...visit(scope, ['/home', '/pricing/'], {
          visitorId: 'daily-1',
          idMode: 'daily_direct',
        }),
        ...visit(scope, ['/other'], {
          visitorId: 'known-2',
          idMode: 'persistent',
        }),
      ]);
      await firstRow(
        'visitor_counts',
        scope,
        {},
        row => Number(row.sessions) === 3
      );

      const row = await firstRow(
        'visitor_counts',
        scope,
        { page: '/pricing' },
        () => true
      );

      expect({
        sessions: Number(row?.sessions),
        known: Number(row?.known_visitors),
        anonymous: Number(row?.anonymous_visitors),
      }).toEqual({ sessions: 2, known: 1, anonymous: 1 });
    });
  });

  describe('engagement', () => {
    it('measures the sessions that viewed the page whole, and counts only its views as page views', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...visit(scope, ['/pricing', '/other', '/pricing']),
        ...visit(scope, ['/pricing/']),
        ...visit(scope, ['/other', '/home', '/away', '/end']),
      ]);
      await firstRow(
        'engagement',
        scope,
        {},
        row => Number(row.pageviews) === 8
      );

      const row = await firstRow(
        'engagement',
        scope,
        { page: '/pricing' },
        () => true
      );

      expect({
        pageviews: Number(row?.pageviews),
        viewsPerSession: Number(row?.views_per_session),
        avgSessionSec: Number(row?.avg_session_sec),
      }).toEqual({ pageviews: 3, viewsPerSession: 2, avgSessionSec: 10 });
    });

    it('gives the bounce rate of the entry pages report and the exit rate of the exit pages report for the page, in both periods', async () => {
      const scope = createScope();
      await seedEdgesOfP(scope);
      const edgeRow = async (pipe: string) =>
        (
          await waitForRow(
            () =>
              pipeRows<Row>(env, pipe, {
                tenant_id: scope.tenantId,
                domain: scope.domain,
                include_previous_period: 'true',
                ...compared,
              }),
            rows =>
              Number(rows.find(row => row.pathname === '/p')?.sessions) > 0
          )
        ).find(row => row.pathname === '/p');
      const entry = await edgeRow('entry_pages');
      const exit = await edgeRow('exit_pages');

      const row = await firstRow(
        'engagement',
        scope,
        { ...compared, page: '/p' },
        () => true
      );

      expect(rates(row, 'bounce_rate')).toEqual([25, 50]);
      expect(rates(row, 'exit_rate')).toEqual([60, 66.67]);
      expect(rates(row, 'bounce_rate')).toEqual(rates(entry, 'bounce_rate'));
      expect(rates(row, 'exit_rate')).toEqual(rates(exit, 'exit_rate'));
      expect(Number(row?.exit_rate_change)).toBeCloseTo(-6.67, 2);
    });

    it('has no exit rate without a page, and no bounce rate for a page no session started on', async () => {
      const scope = createScope();
      await ingestEvents(env, [...visit(scope, ['/home', '/deep'])]);
      const overall = await firstRow(
        'engagement',
        scope,
        {},
        row => Number(row.pageviews) === 2
      );

      const deep = await firstRow(
        'engagement',
        scope,
        { page: '/deep' },
        () => true
      );

      expect(overall?.exit_rate_percent).toBeNull();
      expect(deep?.bounce_rate_percent).toBeNull();
      expect(Number(deep?.exit_rate_percent)).toBe(100);
    });
  });

  describe('the breakdowns', () => {
    const CHROME_DESKTOP = 'Mozilla/5.0 (Macintosh) Chrome/120';
    const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone) Safari';

    const arrival = (
      scope: Scope,
      pages: readonly string[],
      from: {
        readonly referrer: string;
        readonly location: string;
        readonly userAgent: string;
        readonly now?: Date;
      }
    ) => {
      const sessionId = crypto.randomUUID();
      return pages.map((pathname, index) =>
        createPageHitEvent({
          ...scope,
          pathname,
          sessionId,
          location: from.location,
          userAgent: from.userAgent,
          offsetSeconds: index * 10,
          now: from.now,
          ...(index === 0 ? { referrer: from.referrer } : {}),
        })
      );
    };

    const seedArrivals = (scope: Scope) =>
      ingestEvents(env, [
        ...arrival(scope, ['/pricing', '/docs'], {
          referrer: 'https://google.com/',
          location: 'US',
          userAgent: CHROME_DESKTOP,
        }),
        ...arrival(scope, ['/home'], {
          referrer: 'https://news.ycombinator.com/',
          location: 'DE',
          userAgent: SAFARI_IPHONE,
        }),
        ...arrival(scope, ['/blog', '/pricing/'], {
          referrer: 'https://bing.com/',
          location: 'FR',
          userAgent: CHROME_DESKTOP,
        }),
        ...arrival(scope, ['/pricing', '/old'], {
          referrer: 'https://duckduckgo.com/',
          location: 'IT',
          userAgent: CHROME_DESKTOP,
          now: daysFromNow(-1),
        }),
      ]);

    const labels = async (
      pipe: string,
      scope: Scope,
      label: string,
      unfiltered: number
    ) => {
      await waitForRow(
        () =>
          pipeRows<Row>(env, pipe, {
            tenant_id: scope.tenantId,
            domain: scope.domain,
          }),
        rows => rows.length >= unfiltered
      );
      const rows = await pipeRows<Row>(env, pipe, {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        date_from: dayOf(0),
        date_to: dayOf(0),
        page: '/pricing',
      });
      return rows
        .map(row => String(row[label]))
        .filter(value => value !== '')
        .sort((a, b) => a.localeCompare(b));
    };

    it.each([
      ['top_sources', 'referrer', 4, ['bing.com', 'google.com']],
      ['top_locations', 'location', 4, ['FR', 'US']],
      ['top_devices', 'device', 2, ['desktop']],
      ['top_browsers', 'browser', 2, ['chrome']],
      ['entry_pages', 'pathname', 3, ['/blog', '/pricing']],
      ['exit_pages', 'pathname', 4, ['/docs', '/pricing']],
    ])(
      '%s keeps the sessions that viewed the page',
      async (pipe, label, unfiltered, expected) => {
        const scope = createScope();
        await seedArrivals(scope);

        expect(await labels(pipe, scope, label, unfiltered)).toEqual(expected);
      }
    );

    it('channels keeps the sessions that viewed the page, compared with the period before', async () => {
      const scope = createScope();
      await seedArrivals(scope);
      await labels('channels', scope, 'channel', 2);

      const rows = await pipeRows<Row>(env, 'channels', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        page: '/pricing',
        include_previous_period: 'true',
        ...compared,
      });

      expect(
        rows.map(row => [
          row.channel,
          Number(row.sessions),
          Number(row.previous_sessions),
        ])
      ).toEqual([['Organic Search', 2, 1]]);
    });

    it('campaigns keeps the sessions that viewed the page', async () => {
      const scope = createScope();
      const tagged = (pages: readonly string[], source: string) => {
        const sessionId = crypto.randomUUID();
        return pages.map((pathname, index) =>
          createPageHitEvent({
            ...scope,
            pathname,
            sessionId,
            offsetSeconds: index * 10,
            utm: { utm_source: source, utm_medium: 'email' },
          })
        );
      };
      await ingestEvents(env, [
        ...tagged(['/home', '/pricing'], 'newsletter'),
        ...tagged(['/home'], 'digest'),
      ]);

      expect(await labels('campaigns', scope, 'utm', 2)).toEqual([
        'newsletter / email',
      ]);
    });

    it('top_pages lists the pages the sessions that viewed the page went to, compared with the period before', async () => {
      const scope = createScope();
      await seedArrivals(scope);
      await labels('top_pages', scope, 'pathname', 5);

      const rows = await pipeRows<Row>(env, 'top_pages', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        page: '/pricing',
        include_previous_period: 'true',
        ...compared,
      });

      expect(
        rows.map(row => [
          row.pathname,
          Number(row.sessions),
          Number(row.previous_sessions),
        ])
      ).toEqual([
        ['/pricing', 2, 1],
        ['/blog', 1, 0],
        ['/docs', 1, 0],
        ['/old', 0, 1],
      ]);
    });
  });

  describe('conversions', () => {
    it.each(['conversion_summary', 'conversions'])(
      '%s keeps the sessions that viewed the page, leaving out sessions that sent events alone',
      async pipe => {
        const scope = createScope();
        const signedUp = (pages: readonly string[]) => {
          const sessionId = crypto.randomUUID();
          return [
            ...pages.map((pathname, index) =>
              createPageHitEvent({
                ...scope,
                pathname,
                sessionId,
                offsetSeconds: index * 10,
              })
            ),
            createCustomEvent({ ...scope, action: 'signup', sessionId }),
          ];
        };
        await ingestEvents(env, [
          ...signedUp(['/pricing']),
          ...visit(scope, ['/pricing']),
          ...signedUp(['/home']),
          ...signedUp([]),
        ]);
        await firstRow(
          pipe,
          scope,
          { goal_event: 'signup' },
          row => Number(row.conversions) === 3
        );

        const row = await firstRow(
          pipe,
          scope,
          { goal_event: 'signup', page: '/pricing' },
          () => true
        );

        expect([
          Number(row?.sessions),
          Number(row?.conversions),
          Number(row?.conversion_rate_percent),
        ]).toEqual([2, 1, 50]);
      }
    );
  });

  describe('funnels and conversion paths', () => {
    it.each([
      [
        'funnel',
        { steps: JSON.stringify([{ path: '/home' }, { path: '/done' }]) },
        'sessions',
      ],
      ['conversion_paths', { goal_path: '/done' }, 'conversions'],
      ['conversion_flows', { goal_path: '/done' }, 'conversions'],
    ] as const)(
      '%s keeps the journeys of the sessions that viewed the page',
      async (pipe, params, column) => {
        const scope = createScope();
        await ingestEvents(env, [
          ...visit(scope, ['/home', '/pricing', '/done']),
          ...visit(scope, ['/home', '/done']),
        ]);
        await firstRow(pipe, scope, params, row => Number(row[column]) === 2);

        const row = await firstRow(
          pipe,
          scope,
          { ...params, page: '/pricing' },
          () => true
        );

        expect(Number(row?.[column])).toBe(1);
      }
    );
  });

  describe('speed', () => {
    it.each([
      ['web_vitals_current', 2, 1],
      ['web_vitals_routes', 2, 1],
    ])(
      '%s keeps the vitals measured on the page',
      async (pipe, unfiltered, filtered) => {
        const scope = createScope();
        await ingestEvents(env, [
          createWebVitalEvent({
            ...scope,
            name: 'LCP',
            value: 1000,
            pathname: '/pricing/',
          }),
          createWebVitalEvent({
            ...scope,
            name: 'LCP',
            value: 5000,
            pathname: '/home',
          }),
        ]);
        const measured = (params: Readonly<Record<string, string>>) =>
          pipeRows<Row>(env, pipe, {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            min_measurements: '1',
            analysis_type: 'pathnames',
            ...params,
          });
        const size = (rows: readonly Row[]) =>
          pipe === 'web_vitals_current'
            ? Number(rows[0]?.measurements ?? 0)
            : rows.length;
        await waitForRow(
          () => measured({}),
          rows => size(rows) === unfiltered
        );

        expect(size(await measured({ page: '/pricing' }))).toBe(filtered);
      }
    );
  });

  describe('the chart', () => {
    it('gives each day the views of the page and the sessions that viewed it, compared with the day before', async () => {
      const scope = createScope();
      await seedViewsOfPricing(scope);

      const row = await seriesRow('daily_series', scope, {
        compare: 'previous_period',
      });

      expect({
        pageviews: Number(row?.pageviews),
        sessions: Number(row?.sessions),
        previousPageviews: Number(row?.previous_pageviews),
        previousSessions: Number(row?.previous_sessions),
      }).toEqual({
        pageviews: 3,
        sessions: 2,
        previousPageviews: 1,
        previousSessions: 1,
      });
    });

    it('gives each bucket of hours the views of the page and the sessions that viewed it', async () => {
      const scope = createScope();
      await seedViewsOfPricing(scope);

      const row = await seriesRow('hourly_series', scope, {
        bucket_hours: '24',
      });

      expect({
        pageviews: Number(row?.pageviews),
        sessions: Number(row?.sessions),
      }).toEqual({ pageviews: 3, sessions: 2 });
    });

    it('gives each day the bounce and exit rates of the page, compared with the day before', async () => {
      const scope = createScope();
      await seedEdgesOfP(scope);

      const row = await firstRow(
        'daily_engagement_series',
        scope,
        { ...compared, page: '/p' },
        found => Number(found.session_count) === 5
      );

      expect(rates(row, 'bounce_rate')).toEqual([25, 50]);
      expect(rates(row, 'exit_rate')).toEqual([60, 66.67]);
    });

    it('gives each bucket of hours the bounce and exit rates of the page', async () => {
      const scope = createScope();
      await seedEdgesOfP(scope);

      const row = await firstRow(
        'hourly_engagement_series',
        scope,
        {
          date_from: dayOf(0),
          date_to: dayOf(0),
          bucket_hours: '24',
          page: '/p',
        },
        found => Number(found.session_count) === 5
      );

      expect([
        Number(row?.bounce_rate_percent),
        Number(row?.exit_rate_percent),
      ]).toEqual([25, 60]);
    });
  });
});
