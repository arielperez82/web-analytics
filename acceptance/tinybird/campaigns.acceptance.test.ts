import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createRivalTenant,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import {
  pipeRows,
  waitForPipeRows,
} from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

const DAY_MS = 86_400_000;
const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * DAY_MS);
const dayString = (days: number): string =>
  new Date(daysFromNow(days).getTime() - 60_000).toISOString().slice(0, 10);

type CampaignRow = {
  bar_percent: number | string;
  utm: string;
  source: string;
  medium: string;
  campaign: string;
  term: string;
  content: string;
  sessions: number | string;
  hits: number | string;
};

describe.concurrent('campaigns pipe', () => {
  const env = inject('tinybird');
  const campaigns = (
    scope: Scope,
    minRows: number,
    params: Record<string, string> = {},
    minSessions = minRows
  ) =>
    waitForRow(
      () =>
        pipeRows<CampaignRow>(env, 'campaigns', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...params,
        }),
      rows =>
        rows.length >= minRows &&
        rows.reduce((total, row) => total + Number(row.sessions), 0) >=
          minSessions
    );
  const sessionsByLabel = (rows: readonly CampaignRow[]) =>
    Object.fromEntries(
      rows.map(({ utm, sessions }) => [utm, Number(sessions)])
    );
  const arrive = (
    scope: Scope,
    utm: Readonly<Record<string, string>>,
    extra = {}
  ) => createPageHitEvent({ ...scope, pathname: '/', utm, ...extra });

  it('groups sessions by source and medium unless told otherwise', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }),
      arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }),
      arrive(scope, { utm_source: 'newsletter', utm_medium: 'email' }),
    ]);

    const rows = await campaigns(scope, 2);

    expect(sessionsByLabel(rows)).toEqual({
      'google / cpc': 2,
      'newsletter / email': 1,
    });
  });

  it('shows what carries no UTM as a row of its own, named (none)', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {}),
      arrive(scope, { utm_source: 'google' }),
    ]);

    const rows = await campaigns(scope, 2);

    expect(sessionsByLabel(rows)).toEqual({
      '(none) / (none)': 1,
      'google / (none)': 1,
    });
  });

  it('reads capitals and lower case as the same campaign', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'Google', utm_medium: 'CPC' }),
      arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }),
    ]);

    const rows = await campaigns(scope, 1, {}, 2);

    expect(sessionsByLabel(rows)).toEqual({ 'google / cpc': 2 });
  });

  it('breaks sessions down by exactly the dimensions asked for, in the order source, medium, campaign, term, content', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'spring',
        utm_term: 'shoes',
        utm_content: 'hero',
      }),
      arrive(scope, {
        utm_source: 'bing',
        utm_medium: 'cpc',
        utm_campaign: 'spring',
        utm_term: 'shoes',
        utm_content: 'footer',
      }),
    ]);

    const byCampaign = await campaigns(scope, 1, { dimensions: 'campaign' });
    const everything = await campaigns(scope, 2, {
      dimensions: 'content,source,term,campaign,medium',
    });

    expect(sessionsByLabel(byCampaign)).toEqual({ spring: 2 });
    expect(sessionsByLabel(everything)).toEqual({
      'google / cpc / spring / shoes / hero': 1,
      'bing / cpc / spring / shoes / footer': 1,
    });
  });

  it('credits a session to the UTMs of its first page view and counts every page view as a hit', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }, { sessionId }),
      arrive(
        scope,
        { utm_source: 'newsletter', utm_medium: 'email' },
        { sessionId, offsetSeconds: 30 }
      ),
    ]);

    const rows = await campaigns(scope, 1);

    expect(
      rows.map(row => [row.utm, Number(row.sessions), Number(row.hits)])
    ).toEqual([['google / cpc', 1, 2]]);
  });

  it('shows (none) for every dimension that has no value', async () => {
    const scope = createScope();
    await ingestEvents(env, [arrive(scope, { utm_source: 'google' })]);

    const rows = await Promise.all(
      ['source', 'medium', 'campaign', 'term', 'content', 'campaign,term'].map(
        dimensions => campaigns(scope, 1, { dimensions })
      )
    );

    expect(rows.map(each => each.map(row => row.utm))).toEqual([
      ['google'],
      ['(none)'],
      ['(none)'],
      ['(none)'],
      ['(none)'],
      ['(none) / (none)'],
    ]);
  });

  it('lowercases every dimension', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {
        utm_source: 'Google',
        utm_medium: 'CPC',
        utm_campaign: 'Spring',
        utm_term: 'Shoes',
        utm_content: 'Hero',
      }),
    ]);

    const rows = await campaigns(scope, 1, {
      dimensions: 'source,medium,campaign,term,content',
    });

    expect(rows.map(row => row.utm)).toEqual([
      'google / cpc / spring / shoes / hero',
    ]);
  });

  it('credits a session to the first page view on every dimension', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const touch = (name: string) => ({
      utm_source: `${name}-s`,
      utm_medium: `${name}-m`,
      utm_campaign: `${name}-c`,
      utm_term: `${name}-t`,
      utm_content: `${name}-x`,
    });
    await ingestEvents(env, [
      arrive(scope, touch('first'), { sessionId }),
      arrive(scope, touch('second'), { sessionId, offsetSeconds: 30 }),
    ]);

    const rows = await campaigns(scope, 1, {
      dimensions: 'source,medium,campaign,term,content',
    });

    expect(rows.map(row => [row.utm, Number(row.hits)])).toEqual([
      ['first-s / first-m / first-c / first-t / first-x', 2],
    ]);
  });

  it('returns each dimension as its own column, (none) when it has no value, empty when not asked for', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {
        utm_source: 'google',
        utm_campaign: 'spring',
        utm_term: 'shoes',
      }),
    ]);

    const rows = await campaigns(scope, 1, {
      dimensions: 'source,medium,campaign',
    });

    expect(rows).toMatchObject([
      {
        utm: 'google / (none) / spring',
        source: 'google',
        medium: '(none)',
        campaign: 'spring',
        term: '',
        content: '',
      },
    ]);
  });

  it('reads (none) in every chosen dimension column that has no value', async () => {
    const scope = createScope();
    await ingestEvents(env, [arrive(scope, { utm_source: 'google' })]);

    const rows = await campaigns(scope, 1, {
      dimensions: 'source,medium,campaign,term,content',
    });

    expect(rows).toMatchObject([
      {
        source: 'google',
        medium: '(none)',
        campaign: '(none)',
        term: '(none)',
        content: '(none)',
      },
    ]);
  });

  it('keeps rows apart whose labels read the same', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'a / b', utm_medium: 'x' }),
      arrive(scope, { utm_source: 'a', utm_medium: 'b / x' }),
    ]);

    const rows = await campaigns(scope, 2);

    expect(rows.map(row => row.utm)).toEqual(['a / b / x', 'a / b / x']);
    expect(rows.map(row => `${row.source}|${row.medium}`)).toEqual(
      expect.arrayContaining(['a / b|x', 'a|b / x'])
    );
  });

  it.each(['', 'foo', 'bogus,,', ' '])(
    'falls back to source and medium when dimensions %j names none it knows',
    async dimensions => {
      const scope = createScope();
      await ingestEvents(env, [
        arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }),
      ]);

      const rows = await campaigns(scope, 1, { dimensions });

      expect(rows.map(row => row.utm)).toEqual(['google / cpc']);
    }
  );

  it('reads a space after a comma in dimensions as part of the list', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'google', utm_campaign: 'spring' }),
    ]);

    const rows = await campaigns(scope, 1, { dimensions: 'source, campaign' });

    expect(rows.map(row => row.utm)).toEqual(['google / spring']);
  });

  describe('an anonymous visitor who comes back the same day', () => {
    const minutesAgo = (minutes: number): Date =>
      new Date(Date.now() - minutes * 60_000);
    const visit = (
      scope: Scope,
      utm: Readonly<Record<string, string>>,
      visitorId: string,
      minutes: number,
      idMode = 'daily_direct'
    ) =>
      arrive(scope, utm, {
        visitorId,
        idMode,
        now: minutesAgo(minutes),
        sessionId: crypto.randomUUID(),
      });
    const spring = {
      utm_source: 'Google',
      utm_medium: 'cpc',
      utm_campaign: 'spring',
      utm_term: 'shoes',
      utm_content: 'hero',
    };
    const everything = 'source,medium,campaign,term,content';

    it('is credited to the full campaign that first brought them, on later sessions too', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        visit(scope, spring, 'v-1', 50),
        visit(scope, {}, 'v-1', 5),
      ]);

      const rows = await campaigns(scope, 1, { dimensions: everything }, 2);

      expect(sessionsByLabel(rows)).toEqual({
        'google / cpc / spring / shoes / hero': 2,
      });
    });

    it('does not credit a campaign to sessions that came before it', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        visit(scope, {}, 'v-1', 50),
        visit(scope, spring, 'v-1', 5),
      ]);

      const rows = await campaigns(scope, 2, { dimensions: everything });

      expect(sessionsByLabel(rows)).toEqual({
        '(none) / (none) / (none) / (none) / (none)': 1,
        'google / cpc / spring / shoes / hero': 1,
      });
    });

    it('is credited for ids minted by a proxy as well', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        visit(scope, spring, 'v-1', 50, 'daily_proxy'),
        visit(scope, {}, 'v-1', 5, 'daily_proxy'),
      ]);

      const rows = await campaigns(scope, 1, {}, 2);

      expect(sessionsByLabel(rows)).toEqual({ 'google / cpc': 2 });
    });

    it('never passes one visitor’s campaign to another visitor', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        visit(scope, spring, 'v-1', 50),
        visit(scope, {}, 'v-2', 5),
      ]);

      const rows = await campaigns(scope, 2);

      expect(sessionsByLabel(rows)).toEqual({
        'google / cpc': 1,
        '(none) / (none)': 1,
      });
    });
  });

  it('lists the busiest first and stops at the limit, with a page skipped on request', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...['a', 'a', 'a', 'b', 'b', 'c'].map(source =>
        arrive(scope, { utm_source: source, utm_medium: 'm' })
      ),
    ]);

    const capped = await campaigns(scope, 2, { limit: '2' });
    const next = await campaigns(scope, 1, { limit: '2', skip: '2' });

    expect(capped.map(row => row.utm)).toEqual(['a / m', 'b / m']);
    expect(next.map(row => row.utm)).toEqual(['c / m']);
  });

  it('sizes the bars of a later page against the busiest campaign overall', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...['a', 'a', 'a', 'a', 'b', 'b', 'c'].map(source =>
        arrive(scope, { utm_source: source, utm_medium: 'm' })
      ),
    ]);
    await campaigns(scope, 3, {}, 7);

    const next = await campaigns(scope, 1, { limit: '2', skip: '2' });

    expect(next.map(row => [row.utm, Number(row.bar_percent)])).toEqual([
      ['c / m', 25],
    ]);
  });

  it('keeps one tenant out of another tenant’s campaigns', async () => {
    const scope = createScope();
    const rival = createRivalTenant(scope);
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'mine', utm_medium: 'email' }),
      arrive(rival, { utm_source: 'theirs', utm_medium: 'email' }),
    ]);
    await campaigns(scope, 1);
    const theirs = await campaigns(rival, 1);

    const mine = await campaigns(scope, 1);

    expect(sessionsByLabel(mine)).toEqual({ 'mine / email': 1 });
    expect(sessionsByLabel(theirs)).toEqual({ 'theirs / email': 1 });
  });

  it('compares with the days it is given and marks new and gone campaigns', async () => {
    const scope = createScope();
    const spring = { utm_source: 'google', utm_medium: 'cpc' };
    const winter = { utm_source: 'bing', utm_medium: 'cpc' };
    await ingestEvents(env, [
      arrive(scope, spring),
      arrive(scope, spring),
      arrive(scope, { utm_source: 'nl', utm_medium: 'email' }),
      arrive(scope, spring, { now: daysFromNow(-3) }),
      arrive(scope, winter, { now: daysFromNow(-3) }),
      arrive(scope, winter, { now: daysFromNow(-3) }),
    ]);

    const rows = await waitForPipeRows<
      CampaignRow & {
        previous_sessions: number | string;
        sessions_change: number | string;
        status: string;
        bar_percent: number | string;
        previous_bar_percent: number | string;
      }
    >(
      env,
      'campaigns',
      {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        date_from: dayString(0),
        date_to: dayString(0),
        include_previous_period: 'true',
        compare_from: dayString(-3),
        compare_to: dayString(-3),
      },
      3
    );

    expect(
      rows.map(row => ({
        utm: row.utm,
        sessions: Number(row.sessions),
        previous: Number(row.previous_sessions),
        change: Number(row.sessions_change),
        status: row.status,
        bar: Number(row.bar_percent),
        previousBar: Number(row.previous_bar_percent),
      }))
    ).toEqual([
      {
        utm: 'google / cpc',
        sessions: 2,
        previous: 1,
        change: 1,
        status: '',
        bar: 100,
        previousBar: 50,
      },
      {
        utm: 'nl / email',
        sessions: 1,
        previous: 0,
        change: 1,
        status: 'new',
        bar: 50,
        previousBar: 0,
      },
      {
        utm: 'bing / cpc',
        sessions: 0,
        previous: 2,
        change: -2,
        status: 'gone',
        bar: 0,
        previousBar: 100,
      },
    ]);
  });

  it('keeps only the rows whose label contains the search, ignoring case', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'Spring-Sale',
      }),
      arrive(scope, {
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'winter',
      }),
      arrive(scope, {
        utm_source: 'bing',
        utm_medium: 'cpc',
        utm_campaign: 'spring-sale',
      }),
    ]);
    await campaigns(scope, 3, { dimensions: 'source,campaign' });

    const rows = await campaigns(scope, 2, {
      dimensions: 'source,campaign',
      search: 'SPRING',
    });

    expect(sessionsByLabel(rows)).toEqual({
      'google / spring-sale': 1,
      'bing / spring-sale': 1,
    });
  });

  it('treats the search as plain text, not as a pattern', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'a.b', utm_medium: 'm' }),
      arrive(scope, { utm_source: 'axb', utm_medium: 'm' }),
    ]);
    await campaigns(scope, 2);

    const rows = await campaigns(scope, 1, { search: 'a.b' });

    expect(sessionsByLabel(rows)).toEqual({ 'a.b / m': 1 });
  });

  it('finds a label holding a percent sign by searching for it', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: '50%off', utm_medium: 'm' }),
      arrive(scope, { utm_source: '50off', utm_medium: 'm' }),
    ]);
    await campaigns(scope, 2);

    const rows = await campaigns(scope, 1, { search: '50%' });

    expect(sessionsByLabel(rows)).toEqual({ '50%off / m': 1 });
  });

  it('keeps only sessions from the given location', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(
        scope,
        { utm_source: 'es-ad', utm_medium: 'cpc' },
        { location: 'ES' }
      ),
      arrive(
        scope,
        { utm_source: 'fr-ad', utm_medium: 'cpc' },
        { location: 'FR' }
      ),
    ]);
    await campaigns(scope, 2);

    const rows = await campaigns(scope, 1, { location: 'ES' });

    expect(sessionsByLabel(rows)).toEqual({ 'es-ad / cpc': 1 });
  });

  describe('comparing with an earlier period', () => {
    type ComparedRow = CampaignRow & {
      previous_sessions: number | string;
      sessions_change: number | string;
      status: string;
      bar_percent: number | string;
      previous_bar_percent: number | string;
    };
    const today = () => ({
      date_from: dayString(0),
      date_to: dayString(0),
      include_previous_period: 'true',
      compare_from: dayString(-3),
      compare_to: dayString(-3),
    });
    const comparing = (
      scope: Scope,
      sessionsInBothPeriods: number,
      params: Record<string, string> = {}
    ) =>
      waitForRow(
        () =>
          pipeRows<ComparedRow>(env, 'campaigns', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            ...today(),
            ...params,
          }),
        rows =>
          rows.reduce(
            (total, row) =>
              total + Number(row.sessions) + Number(row.previous_sessions),
            0
          ) >= sessionsInBothPeriods
      );
    const figures = (rows: readonly ComparedRow[]) =>
      rows.map(row => ({
        utm: row.utm,
        sessions: Number(row.sessions),
        previous: Number(row.previous_sessions),
        status: row.status,
        bar: Number(row.bar_percent),
        previousBar: Number(row.previous_bar_percent),
      }));
    const visit = (
      scope: Scope,
      utm: Readonly<Record<string, string>>,
      when: Date,
      extra = {}
    ) => arrive(scope, utm, { now: when, ...extra });

    it('credits a returning anonymous visitor to the campaign they arrived with in each period separately', async () => {
      const scope = createScope();
      const returning = { visitorId: 'v-1', idMode: 'daily_direct' };
      const session = () => ({ ...returning, sessionId: crypto.randomUUID() });
      await ingestEvents(env, [
        visit(
          scope,
          { utm_source: 'spring-ad', utm_medium: 'cpc' },
          new Date('2026-11-10T11:10:00Z'),
          session()
        ),
        visit(scope, {}, new Date('2026-11-10T11:55:00Z'), session()),
        visit(
          scope,
          { utm_source: 'winter-ad', utm_medium: 'cpc' },
          new Date('2026-11-07T11:10:00Z'),
          session()
        ),
        visit(scope, {}, new Date('2026-11-07T11:55:00Z'), session()),
      ]);

      const rows = await comparing(scope, 4, {
        dimensions: 'source,medium',
        date_from: '2026-11-10',
        date_to: '2026-11-10',
        compare_from: '2026-11-07',
        compare_to: '2026-11-07',
      });

      expect(figures(rows)).toEqual([
        {
          utm: 'spring-ad / cpc',
          sessions: 2,
          previous: 0,
          status: 'new',
          bar: 100,
          previousBar: 0,
        },
        {
          utm: 'winter-ad / cpc',
          sessions: 0,
          previous: 2,
          status: 'gone',
          bar: 0,
          previousBar: 100,
        },
      ]);
    });

    it('gives every page of a long comparison the same figures it has when listed whole', async () => {
      const scope = createScope();
      const sessionsOf = (source: string, count: number, days: number) =>
        Array.from({ length: count }, () =>
          visit(scope, { utm_source: source }, daysFromNow(days))
        );
      await ingestEvents(env, [
        ...sessionsOf('a', 4, 0),
        ...sessionsOf('b', 3, 0),
        ...sessionsOf('c', 2, 0),
        ...sessionsOf('d', 1, 0),
        ...sessionsOf('a', 1, -3),
        ...sessionsOf('e', 5, -3),
      ]);
      const whole = figures(
        await comparing(scope, 16, { dimensions: 'source' })
      );
      const page = async (skip: string) =>
        figures(
          await pipeRows<ComparedRow>(env, 'campaigns', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            ...today(),
            dimensions: 'source',
            limit: '2',
            skip,
          })
        );
      const pages = [await page('0'), await page('2'), await page('4')];

      expect(whole.map(row => row.utm)).toEqual(['a', 'b', 'c', 'd', 'e']);
      expect(pages.flat()).toEqual(whole);
    });

    it('shows a campaign that matches the search only in the earlier period as gone, sizing bars from the matches alone', async () => {
      const scope = createScope();
      const campaign = (name: string) => ({ utm_campaign: name });
      await ingestEvents(env, [
        visit(scope, campaign('spring-sale'), daysFromNow(0)),
        visit(scope, campaign('spring-sale'), daysFromNow(0)),
        visit(scope, campaign('winter'), daysFromNow(0)),
        visit(scope, campaign('spring-sale'), daysFromNow(-3)),
        ...Array.from({ length: 3 }, () =>
          visit(scope, campaign('old-spring'), daysFromNow(-3))
        ),
        ...Array.from({ length: 5 }, () =>
          visit(scope, campaign('unrelated'), daysFromNow(-3))
        ),
      ]);
      await comparing(scope, 12, { dimensions: 'campaign' });

      const rows = await comparing(scope, 6, {
        dimensions: 'campaign',
        search: 'SPRING',
      });

      expect(
        figures(rows).map(row => ({
          ...row,
          bar: Math.round(row.bar),
          previousBar: Math.round(row.previousBar),
        }))
      ).toEqual([
        {
          utm: 'spring-sale',
          sessions: 2,
          previous: 1,
          status: '',
          bar: 67,
          previousBar: 33,
        },
        {
          utm: 'old-spring',
          sessions: 0,
          previous: 3,
          status: 'gone',
          bar: 0,
          previousBar: 100,
        },
      ]);
    });

    it('applies the location and device filters to both periods, leaving out what they exclude', async () => {
      const scope = createScope();
      const iphone = 'Mozilla/5.0 (iPhone) Safari';
      const desktop = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0';
      const paid = { utm_source: 'google' };
      const hit = (days: number, location: string, userAgent: string) =>
        visit(scope, paid, daysFromNow(days), { location, userAgent });
      await ingestEvents(env, [
        hit(0, 'ES', iphone),
        hit(0, 'ES', iphone),
        hit(0, 'FR', iphone),
        hit(0, 'ES', desktop),
        hit(-3, 'ES', iphone),
        hit(-3, 'FR', iphone),
        hit(-3, 'FR', iphone),
        hit(-3, 'ES', desktop),
      ]);
      await comparing(scope, 8, { dimensions: 'source' });

      const rows = await comparing(scope, 3, {
        dimensions: 'source',
        location: 'ES',
        device: 'mobile-ios',
      });

      expect(
        figures(rows).map(({ utm, sessions, previous }) => ({
          utm,
          sessions,
          previous,
        }))
      ).toEqual([{ utm: 'google', sessions: 2, previous: 1 }]);
    });
  });
});
