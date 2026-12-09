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

const compared = {
  date_from: dayOf(0),
  date_to: dayOf(0),
  compare: 'previous_period',
};

type Touch = {
  readonly pathname: string;
  readonly referrer?: string;
  readonly utm?: Readonly<Record<string, string>>;
};

type Visitor = {
  readonly visitorId?: string;
  readonly idMode?: string;
  readonly now?: Date;
  readonly location?: string;
};

describe.concurrent('filtering by how sessions arrived', () => {
  const env = inject('tinybird');

  const session = (
    scope: Scope,
    touches: readonly Touch[],
    visitor: Visitor = {}
  ) => {
    const sessionId = crypto.randomUUID();
    return touches.map((touch, index) =>
      createPageHitEvent({
        ...scope,
        ...visitor,
        ...touch,
        sessionId,
        offsetSeconds: index * 10,
      })
    );
  };

  const rows = (
    pipe: string,
    scope: Scope,
    params: Readonly<Record<string, string>>
  ) =>
    pipeRows<Row>(env, pipe, {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...params,
    });

  const settled = (scope: Scope, sessions: number) =>
    waitForRow(
      () => rows('visitor_counts', scope, compared),
      found =>
        Number(found[0]?.sessions) + Number(found[0]?.previous_sessions) ===
        sessions
    );

  const countedSessions = async (
    scope: Scope,
    filter: Readonly<Record<string, string>>
  ) => {
    const [row] = await rows('visitor_counts', scope, {
      ...compared,
      ...filter,
    });
    return [Number(row?.sessions), Number(row?.previous_sessions)];
  };

  const breakdownSessions = async (
    pipe: string,
    scope: Scope,
    label: string,
    value: string,
    params: Readonly<Record<string, string>> = {}
  ) => {
    const row = (
      await rows(pipe, scope, {
        ...compared,
        include_previous_period: 'true',
        ...params,
      })
    ).find(found => found[label] === value);
    return [Number(row?.sessions ?? 0), Number(row?.previous_sessions ?? 0)];
  };

  describe('by source', () => {
    const seed = (scope: Scope) => {
      const site = `https://${scope.domain}/`;
      return ingestEvents(env, [
        ...session(scope, [
          { pathname: '/', referrer: 'https://www.google.com/' },
          { pathname: '/docs', referrer: site },
          { pathname: '/again', referrer: 'https://bing.com/search' },
        ]),
        ...session(scope, [{ pathname: '/', referrer: 'https://bing.com/' }]),
        ...session(scope, [{ pathname: '/' }]),
        ...session(scope, [{ pathname: '/', referrer: 'https://google.com/' }]),
        ...session(scope, [{ pathname: '/', referrer: 'https://bing.com/' }], {
          now: daysFromNow(-1),
        }),
      ]);
    };

    it('counts the sessions the Sources list gives that source, in both periods, every referrer a session carried counting', async () => {
      const scope = createScope();
      await seed(scope);
      await settled(scope, 5);

      const counted = await countedSessions(scope, { source: 'bing.com' });

      expect(counted).toEqual([2, 1]);
      expect(counted).toEqual(
        await breakdownSessions('top_sources', scope, 'referrer', 'bing.com')
      );
      expect(await countedSessions(scope, { source: 'google.com' })).toEqual(
        await breakdownSessions('top_sources', scope, 'referrer', 'google.com')
      );
    });
  });

  describe('by channel', () => {
    const later = () => new Date(Date.now() + 30_000);
    const paid = { utm_source: 'google', utm_medium: 'cpc' };

    const seed = (scope: Scope) => {
      const anonymous = {
        visitorId: crypto.randomUUID(),
        idMode: 'daily_direct',
      };
      return ingestEvents(env, [
        ...session(scope, [{ pathname: '/', utm: paid }]),
        ...session(scope, [{ pathname: '/', utm: paid }], anonymous),
        ...session(
          scope,
          [{ pathname: '/', referrer: 'https://google.com/' }],
          { ...anonymous, now: later() }
        ),
        ...session(scope, [{ pathname: '/', referrer: 'https://bing.com/' }]),
        ...session(scope, [{ pathname: '/' }]),
        ...session(scope, [{ pathname: '/', utm: paid }], {
          now: daysFromNow(-1),
        }),
        ...session(scope, [{ pathname: '/', referrer: 'https://bing.com/' }], {
          now: daysFromNow(-1),
        }),
      ]);
    };

    it('counts the sessions the Channels list gives that channel, in both periods, a later session of an anonymous visitor keeping its campaign', async () => {
      const scope = createScope();
      await seed(scope);
      await settled(scope, 7);

      const counted = await countedSessions(scope, { channel: 'Paid' });

      expect(counted).toEqual([3, 1]);
      expect(counted).toEqual(
        await breakdownSessions('channels', scope, 'channel', 'Paid')
      );
      expect(
        await countedSessions(scope, { channel: 'Organic Search' })
      ).toEqual(
        await breakdownSessions('channels', scope, 'channel', 'Organic Search')
      );
    });
  });
  describe('by campaign', () => {
    const later = () => new Date(Date.now() + 30_000);
    const tagged = (campaign: string, medium = 'email') => ({
      utm_source: 'newsletter',
      utm_medium: medium,
      utm_campaign: campaign,
    });

    const seed = (scope: Scope) => {
      const anonymous = {
        visitorId: crypto.randomUUID(),
        idMode: 'daily_direct',
      };
      return ingestEvents(env, [
        ...session(scope, [{ pathname: '/', utm: tagged('Spring_Sale') }]),
        ...session(
          scope,
          [{ pathname: '/', utm: tagged('spring_sale', 'cpc') }],
          anonymous
        ),
        ...session(scope, [{ pathname: '/' }], { ...anonymous, now: later() }),
        ...session(scope, [{ pathname: '/', utm: tagged('autumn') }]),
        ...session(scope, [{ pathname: '/' }]),
        ...session(scope, [{ pathname: '/', utm: tagged('spring_sale') }], {
          now: daysFromNow(-1),
        }),
      ]);
    };

    it('counts the sessions the Campaigns list by campaign gives that campaign, in both periods, written as it lists them', async () => {
      const scope = createScope();
      await seed(scope);
      await settled(scope, 6);
      const byCampaign = { dimensions: 'campaign' };

      const counted = await countedSessions(scope, { campaign: 'spring_sale' });

      expect(counted).toEqual([3, 1]);
      expect(counted).toEqual(
        await breakdownSessions(
          'campaigns',
          scope,
          'campaign',
          'spring_sale',
          byCampaign
        )
      );
      expect(await countedSessions(scope, { campaign: 'autumn' })).toEqual(
        await breakdownSessions(
          'campaigns',
          scope,
          'campaign',
          'autumn',
          byCampaign
        )
      );
    });
  });
  describe('what the figures cover', () => {
    const seed = (scope: Scope) =>
      ingestEvents(env, [
        ...session(
          scope,
          [
            { pathname: '/', referrer: 'https://google.com/' },
            { pathname: '/pricing' },
            { pathname: '/docs' },
          ],
          { location: 'US' }
        ),
        ...session(
          scope,
          [
            { pathname: '/', referrer: 'https://google.com/' },
            { pathname: '/about' },
          ],
          { location: 'FR' }
        ),
        ...session(
          scope,
          [{ pathname: '/pricing', referrer: 'https://bing.com/' }],
          { location: 'US' }
        ),
      ]);

    const today = { date_from: dayOf(0), date_to: dayOf(0) };
    const google = { source: 'google.com' };

    const first = async (
      pipe: string,
      scope: Scope,
      params: Readonly<Record<string, string>>
    ) => (await rows(pipe, scope, { ...today, ...params }))[0];

    it.each([
      ['engagement', 'pageviews', 5, {}],
      ['engagement', 'views_per_session', 2.5, {}],
      ['daily_series', 'pageviews', 5, {}],
      ['daily_series', 'sessions', 2, {}],
      ['hourly_series', 'pageviews', 5, { bucket_hours: '24' }],
      ['hourly_series', 'sessions', 2, { bucket_hours: '24' }],
      ['daily_engagement_series', 'session_count', 2, {}],
      ['hourly_engagement_series', 'session_count', 2, { bucket_hours: '24' }],
    ] as const)(
      '%s measures the sessions that arrived that way whole: %s is %s',
      async (pipe, column, expected, extra) => {
        const scope = createScope();
        await seed(scope);
        await settled(scope, 3);

        const row = await first(pipe, scope, { ...extra, ...google });

        expect(Number(row?.[column])).toBe(expected);
      }
    );

    it('combines with the page in context and the country, each narrowing further', async () => {
      const scope = createScope();
      await seed(scope);
      await settled(scope, 3);
      const sessions = async (params: Readonly<Record<string, string>>) =>
        Number((await first('visitor_counts', scope, params))?.sessions);

      expect(await sessions({ ...google, location: 'FR' })).toBe(1);
      expect(await sessions({ ...google, page: '/pricing' })).toBe(1);
      expect(
        await sessions({ ...google, page: '/pricing', location: 'FR' })
      ).toBe(0);
      expect(
        Number(
          (await first('engagement', scope, { ...google, page: '/pricing' }))
            ?.pageviews
        )
      ).toBe(1);
    });
  });

  describe('a value holding a percent sign', () => {
    it('reaches the campaign as the list writes it', async () => {
      const scope = createScope();
      const tagged = (campaign: string) =>
        session(scope, [
          {
            pathname: '/',
            utm: { utm_medium: 'email', utm_campaign: campaign },
          },
        ]);
      await ingestEvents(env, [...tagged('50%off'), ...tagged('50off')]);
      await settled(scope, 2);

      expect(await countedSessions(scope, { campaign: '50%off' })).toEqual([
        1, 0,
      ]);
      expect(
        await breakdownSessions('campaigns', scope, 'campaign', '50%off', {
          dimensions: 'campaign',
        })
      ).toEqual([1, 0]);
    });
  });
});
