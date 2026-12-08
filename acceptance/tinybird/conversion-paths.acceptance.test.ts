import { describe, expect, inject, it } from 'vitest';

import {
  DEFAULT_PATH_DEPTH,
  MAX_PATH_DEPTH,
} from '../../apps/dashboard/src/lib/conversion-paths';
import {
  CONVERSION_PATH_DEPTH,
  CONVERSION_PATH_MAX_DEPTH,
} from '../../apps/tinybird/src/endpoints';
import {
  type AnalyticsEventRow,
  createCustomEvent,
  createPageHitEvent,
  createRivalTenant,
  createScope,
  createSiblingSite,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type PathRow = {
  steps: readonly string[];
  sessions: number | string;
  share_percent: number | null;
  bar_percent: number;
  conversions: number | string;
  previous_sessions?: number | string;
  previous_share_percent?: number | null;
  share_change?: number | null;
  previous_conversions?: number | string;
  status?: string;
};

type Touch =
  | { readonly event: string; readonly payload?: Record<string, unknown> }
  | { readonly page: string };

type Goal = Readonly<Record<string, string>>;

const THANKS: Goal = { goal_path: '/thanks' };

const DAY_MS = 86_400_000;
const dayOf = (days: number): string =>
  new Date(Date.now() + days * DAY_MS - 60_000).toISOString().slice(0, 10);

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const BOT_UA =
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

describe.concurrent('conversion paths', () => {
  const env = inject('tinybird');

  const session = (
    scope: Scope,
    touches: readonly Touch[],
    extra: { readonly userAgent?: string; readonly daysAgo?: number } = {}
  ): readonly AnalyticsEventRow[] => {
    const sessionId = crypto.randomUUID();
    const start = Date.now() - (extra.daysAgo ?? 0) * DAY_MS;
    return touches.map((touch, index) => {
      const offsetSeconds = index * 30;
      if ('page' in touch)
        return createPageHitEvent({
          ...scope,
          pathname: touch.page,
          sessionId,
          offsetSeconds,
          now: new Date(start),
          ...(extra.userAgent === undefined
            ? {}
            : { userAgent: extra.userAgent }),
        });
      return createCustomEvent({
        ...scope,
        action: touch.event,
        payload: touch.payload ?? {},
        sessionId,
        now: new Date(start + offsetSeconds * 1000),
      });
    });
  };

  const pages = (...paths: readonly string[]): readonly Touch[] =>
    paths.map(page => ({ page }));

  const pathsTo = (
    scope: Scope,
    goal: Goal,
    isReady: (rows: readonly PathRow[]) => boolean,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<PathRow>(env, 'conversion_paths', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...goal,
          ...params,
        }),
      isReady
    );

  const atLeast = (count: number) => (rows: readonly PathRow[]) =>
    rows.length >= count;

  const summary = (rows: readonly PathRow[]) =>
    rows.map(row => [row.steps, Number(row.sessions)]);

  it('lists the pages that led to the goal page, most converting sessions first', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/home', '/pricing', '/thanks')),
      ...session(scope, pages('/home', '/pricing', '/thanks')),
      ...session(scope, pages('/blog', '/thanks')),
      ...session(scope, pages('/home', '/pricing')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(2));

    expect(summary(rows)).toEqual([
      [['(entry)', '/home', '/pricing'], 2],
      [['(entry)', '/blog'], 1],
    ]);
  });

  it('gives each path its share of the converting sessions, the total, and a bar sized against the busiest path', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/a', '/thanks')),
      ...session(scope, pages('/a', '/thanks')),
      ...session(scope, pages('/a', '/thanks')),
      ...session(scope, pages('/b', '/thanks')),
      ...session(scope, pages('/a', '/b')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(2));

    expect(
      rows.map(row => [
        row.steps,
        Number(row.share_percent),
        Number(row.conversions),
        Number(row.bar_percent),
      ])
    ).toEqual([
      [['(entry)', '/a'], 75, 4, 100],
      [['(entry)', '/b'], 25, 4, 33.33],
    ]);
  });

  it('pages through the paths, keeping shares, totals and bars of the whole list', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...[1, 2, 3].flatMap(() => session(scope, pages('/a', '/thanks'))),
      ...[1, 2].flatMap(() => session(scope, pages('/b', '/thanks'))),
      ...session(scope, pages('/c', '/thanks')),
    ]);
    await pathsTo(scope, THANKS, atLeast(3));

    const second = await pathsTo(scope, THANKS, atLeast(1), {
      limit: '1',
      skip: '1',
    });

    expect(
      second.map(row => [
        row.steps,
        Number(row.sessions),
        Number(row.share_percent),
        Number(row.conversions),
        Number(row.bar_percent),
      ])
    ).toEqual([[['(entry)', '/b'], 2, 33.33, 6, 66.67]]);
  });

  it('orders paths with as many sessions by their steps', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/c', '/thanks')),
      ...session(scope, pages('/a', '/thanks')),
      ...session(scope, pages('/b', '/thanks')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(3));

    expect(summary(rows)).toEqual([
      [['(entry)', '/a'], 1],
      [['(entry)', '/b'], 1],
      [['(entry)', '/c'], 1],
    ]);
  });

  it('keeps the last three pages by default, and no (entry) when the session began further back', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/a', '/b', '/c', '/d', '/thanks')),
      ...session(scope, pages('/b', '/c', '/d', '/thanks')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(2));

    expect(summary(rows)).toEqual([
      [['(entry)', '/b', '/c', '/d'], 1],
      [['/b', '/c', '/d'], 1],
    ]);
  });

  it('follows as many pages back as the depth asked for', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/a', '/b', '/c', '/d', '/e', '/f', '/thanks')),
    ]);

    const deepest = await pathsTo(scope, THANKS, atLeast(1), {
      depth: '5',
    });
    const shallowest = await pathsTo(scope, THANKS, atLeast(1), {
      depth: '1',
    });

    expect(summary(deepest)).toEqual([[['/b', '/c', '/d', '/e', '/f'], 1]]);
    expect(summary(shallowest)).toEqual([[['/f'], 1]]);
  });

  it('collapses a reload into one step but keeps a page visited again later', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/a', '/a', '/b', '/a', '/thanks')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(1));

    expect(summary(rows)).toEqual([[['(entry)', '/a', '/b', '/a'], 1]]);
  });

  it('ends a path at the first conversion and counts the session once', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/a', '/thanks', '/b', '/c', '/thanks')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(1));

    expect(summary(rows)).toEqual([[['(entry)', '/a'], 1]]);
  });

  it('gives a session that landed on the goal page a path of (entry) alone', async () => {
    const scope = createScope();
    await ingestEvents(env, [...session(scope, pages('/thanks', '/home'))]);

    const rows = await pathsTo(scope, THANKS, atLeast(1));

    expect(summary(rows)).toEqual([[['(entry)'], 1]]);
  });

  it('follows the order the pages were viewed in, not the order they arrived in', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const view = (pathname: string, offsetSeconds: number) =>
      createPageHitEvent({ ...scope, pathname, sessionId, offsetSeconds });
    await ingestEvents(env, [
      view('/thanks', 90),
      view('/b', 30),
      view('/c', 60),
      view('/a', 0),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(1));

    expect(summary(rows)).toEqual([[['(entry)', '/a', '/b', '/c'], 1]]);
  });

  it('treats a trailing slash as the same page, in the goal and in the path', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/pricing/', '/thanks')),
      ...session(scope, pages('/pricing', '/thanks/')),
    ]);

    const rows = await pathsTo(scope, { goal_path: '/thanks/' }, atLeast(1));

    expect(summary(rows)).toEqual([[['(entry)', '/pricing'], 2]]);
  });

  it('leads an event goal back from the page it happened on, other events being no steps', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [
        { page: '/pricing' },
        { event: 'video_played' },
        { page: '/signup' },
        { event: 'signup_completed' },
        { page: '/welcome' },
      ]),
    ]);

    const rows = await pathsTo(
      scope,
      { goal_event: 'signup_completed' },
      atLeast(1)
    );

    expect(summary(rows)).toEqual([[['(entry)', '/pricing', '/signup'], 1]]);
  });

  it('keeps the page an event goal happened on when both fall in the same second', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const now = new Date();
    await ingestEvents(env, [
      createPageHitEvent({ ...scope, pathname: '/pricing', sessionId, now }),
      createPageHitEvent({
        ...scope,
        pathname: '/signup',
        sessionId,
        now,
        offsetSeconds: 30,
      }),
      createCustomEvent({
        ...scope,
        action: 'signup_completed',
        sessionId,
        now: new Date(now.getTime() + 30_000),
      }),
    ]);

    const rows = await pathsTo(
      scope,
      { goal_event: 'signup_completed' },
      atLeast(1)
    );

    expect(summary(rows)).toEqual([[['(entry)', '/pricing', '/signup'], 1]]);
  });

  it('gives a session that converted on an event without viewing a page a path of (entry) alone', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ event: 'signup_completed' }]),
    ]);

    const rows = await pathsTo(
      scope,
      { goal_event: 'signup_completed' },
      atLeast(1)
    );

    expect(summary(rows)).toEqual([[['(entry)'], 1]]);
  });

  it('matches an event goal on conditions as conversions do', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/a' }, { event: 'Checkout_Paid' }]),
      ...session(scope, [{ page: '/b' }, { event: 'checkout_failed' }]),
      ...session(scope, [{ page: '/a' }, { event: 'checkout_done' }]),
    ]);

    const rows = await pathsTo(
      scope,
      {
        goal_event_match: JSON.stringify([
          {
            op: 'starts_with',
            values: ['checkout_'],
            not: false,
            ignore_case: true,
          },
          { op: 'contains', values: ['failed'], not: true, ignore_case: false },
        ]),
      },
      atLeast(1)
    );

    expect(summary(rows)).toEqual([[['(entry)', '/a'], 2]]);
  });

  it('narrows to sessions by the country they first arrived from, even when they move on', async () => {
    const scope = createScope();
    const hits = (
      visits: readonly (readonly [string, string])[]
    ): readonly AnalyticsEventRow[] => {
      const sessionId = crypto.randomUUID();
      return visits.map(([pathname, location], index) =>
        createPageHitEvent({
          ...scope,
          pathname,
          location,
          sessionId,
          offsetSeconds: index * 30,
        })
      );
    };
    await ingestEvents(env, [
      ...hits([
        ['/from-spain', 'ES'],
        ['/thanks', 'US'],
      ]),
      ...hits([
        ['/unknown-first', ''],
        ['/from-spain-later', 'ES'],
        ['/thanks', 'US'],
      ]),
      ...hits([
        ['/from-us', 'US'],
        ['/thanks', 'US'],
      ]),
    ]);

    const spain = await pathsTo(scope, THANKS, atLeast(2), { location: 'ES' });
    const us = await pathsTo(scope, THANKS, atLeast(1), { location: 'US' });

    expect(summary(spain)).toEqual([
      [['(entry)', '/from-spain'], 1],
      [['(entry)', '/unknown-first', '/from-spain-later'], 1],
    ]);
    expect(summary(us)).toEqual([[['(entry)', '/from-us'], 1]]);
  });

  it('narrows to sessions on the filtered device', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/phone', '/thanks'), { userAgent: MOBILE_UA }),
      ...session(scope, pages('/desk', '/thanks')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(1), {
      device: 'mobile-ios',
    });

    expect(summary(rows)).toEqual([[['(entry)', '/phone'], 1]]);
  });

  it('leaves bots out unless asked to include them', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/human', '/thanks')),
      ...session(scope, pages('/crawler', '/thanks'), { userAgent: BOT_UA }),
    ]);

    const withBots = await pathsTo(scope, THANKS, atLeast(2), {
      include_bots: '1',
    });
    const humans = await pathsTo(scope, THANKS, atLeast(1));

    expect(summary(withBots)).toEqual([
      [['(entry)', '/crawler'], 1],
      [['(entry)', '/human'], 1],
    ]);
    expect(summary(humans)).toEqual([[['(entry)', '/human'], 1]]);
  });

  it('never follows the sessions of another tenant on the same domain, or of a sibling site, nor events without a session', async () => {
    const mine = createScope();
    const rival = createRivalTenant(mine);
    const sibling = createSiblingSite(mine);
    await ingestEvents(env, [
      ...session(mine, pages('/mine', '/thanks')),
      ...session(rival, pages('/secret', '/thanks')),
      ...session(sibling, pages('/secret', '/thanks')),
      createPageHitEvent({ ...mine, pathname: '/nobody', sessionId: '' }),
      createPageHitEvent({
        ...mine,
        pathname: '/thanks',
        sessionId: '',
        offsetSeconds: 30,
      }),
    ]);
    await pathsTo(rival, THANKS, atLeast(1));

    const rows = await pathsTo(mine, THANKS, atLeast(1));
    const acrossSites = await waitForRow(
      () =>
        pipeRows<PathRow>(env, 'conversion_paths', {
          tenant_id: mine.tenantId,
          ...THANKS,
        }),
      atLeast(2)
    );

    expect(summary(rows)).toEqual([[['(entry)', '/mine'], 1]]);
    expect(summary(acrossSites)).toEqual([
      [['(entry)', '/mine'], 1],
      [['(entry)', '/secret'], 1],
    ]);
  });

  it('compares with the period before: new and gone paths, shares, their change in points and both totals', async () => {
    const scope = createScope();
    const yesterday = { daysAgo: 1 };
    await ingestEvents(env, [
      ...session(scope, pages('/a', '/thanks')),
      ...session(scope, pages('/a', '/thanks')),
      ...session(scope, pages('/new', '/thanks')),
      ...session(scope, pages('/a', '/thanks'), yesterday),
      ...session(scope, pages('/old', '/thanks'), yesterday),
    ]);

    const rows = await pathsTo(
      scope,
      THANKS,
      r => r.length >= 3 && r.some(row => Number(row.previous_sessions) > 0),
      {
        date_from: dayOf(0),
        date_to: dayOf(0),
        include_previous_period: 'true',
        compare_from: dayOf(-1),
        compare_to: dayOf(-1),
      }
    );

    const row = (path: string) =>
      rows.find(found => found.steps.join(' ') === `(entry) ${path}`);
    expect(row('/a')).toMatchObject({
      sessions: 2,
      previous_sessions: 1,
      share_percent: 66.67,
      previous_share_percent: 50,
      share_change: 16.67,
      conversions: 3,
      previous_conversions: 2,
      status: '',
    });
    expect(row('/new')).toMatchObject({
      status: 'new',
      previous_share_percent: null,
    });
    expect(row('/old')).toMatchObject({
      status: 'gone',
      sessions: 0,
      share_percent: null,
      share_change: null,
    });
    expect(rows.map(found => found.steps.at(-1))).toEqual([
      '/a',
      '/new',
      '/old',
    ]);
  });

  it('judges each period on its own events, so pages before the range are no part of a path in it', async () => {
    const scope = createScope();
    const midnight = new Date(
      `${new Date().toISOString().slice(0, 10)}T00:00:00Z`
    );
    const sessionId = crypto.randomUUID();
    const at = (pathname: string, secondsFromMidnight: number) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        now: new Date(midnight.getTime() + 60_000 + secondsFromMidnight * 1000),
      });
    await ingestEvents(env, [at('/late', -30), at('/thanks', 30)]);
    const today = midnight.toISOString().slice(0, 10);

    const rows = await pathsTo(scope, THANKS, atLeast(1), {
      date_from: today,
      date_to: today,
    });

    expect(summary(rows)).toEqual([[['(entry)'], 1]]);
  });

  it('covers at most 366 days, in days or as an exact window, so one request cannot scan years of events', async () => {
    const scope = createScope();
    const read = (params: Record<string, string>) =>
      pipeRows<PathRow>(env, 'conversion_paths', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        ...THANKS,
        ...params,
      });
    const days = (count: number) =>
      read({ date_from: dayOf(1 - count), date_to: dayOf(0) });
    const end = new Date(
      `${new Date().toISOString().slice(0, 13)}:00:00Z`
    ).getTime();
    const window = (seconds: number) =>
      read({
        from_at: new Date(end - seconds * 1000).toISOString(),
        to_at: new Date(end).toISOString(),
      });
    const TOO_LONG =
      /failed with 400.*Conversion paths cover at most 366 days/s;

    await expect(days(366)).resolves.toEqual([]);
    await expect(days(367)).rejects.toThrow(TOO_LONG);
    await expect(window(366 * 86_400)).resolves.toEqual([]);
    await expect(window(366 * 86_400 + 3600)).rejects.toThrow(TOO_LONG);
  });

  it('uses the same depths as the dashboard validator', () => {
    expect([CONVERSION_PATH_DEPTH, CONVERSION_PATH_MAX_DEPTH]).toEqual([
      DEFAULT_PATH_DEPTH,
      MAX_PATH_DEPTH,
    ]);
  });

  describe('refuses a goal it cannot judge', () => {
    const refused = (goal: Goal) =>
      pipeRows<PathRow>(env, 'conversion_paths', {
        tenant_id: createScope().tenantId,
        ...goal,
      });
    const ONE_GOAL =
      /failed with 400.*Give exactly one of goal_path, goal_event or goal_event_match/s;

    it('without a goal', async () => {
      await expect(refused({})).rejects.toThrow(ONE_GOAL);
    });

    it('with two goals', async () => {
      await expect(
        refused({ goal_path: '/thanks', goal_event: 'signup' })
      ).rejects.toThrow(ONE_GOAL);
    });

    it('with conditions that are not a list of conditions', async () => {
      await expect(
        refused({ goal_event_match: '{"op":"equals"}' })
      ).rejects.toThrow(/failed with 400.*goal_event_match must be a list/s);
    });

    it('with conditions longer than conversions take', async () => {
      await expect(
        refused({
          goal_event_match: JSON.stringify([
            {
              op: 'equals',
              values: ['x'.repeat(1001)],
              not: false,
              ignore_case: false,
            },
          ]),
        })
      ).rejects.toThrow(
        /failed with 400.*goal_event_match must be at most 1000 characters/s
      );
    });
  });

  it.each(['0', '6', '-1'])('refuses a depth of %s', async depth => {
    const scope = createScope();

    await expect(
      pipeRows<PathRow>(env, 'conversion_paths', {
        tenant_id: scope.tenantId,
        ...THANKS,
        depth,
      })
    ).rejects.toThrow(/failed with 400.*depth must be 1 to 5/s);
  });
});
