import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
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
  });
});
