import { describe, expect, inject, it } from 'vitest';

import { FUNNEL_MAX_RANGE_DAYS as PROXY_MAX_RANGE_DAYS } from '../../apps/dashboard/src/lib/endpoint-proxy';
import {
  MAX_FUNNEL_STEPS,
  MAX_STEPS_PARAM_LENGTH,
  MIN_FUNNEL_STEPS,
} from '../../apps/dashboard/src/lib/funnel-steps';
import {
  FUNNEL_MAX_RANGE_DAYS,
  FUNNEL_MAX_STEPS,
  FUNNEL_MIN_STEPS,
  FUNNEL_STEPS_MAX_LENGTH,
} from '../../apps/tinybird/src/endpoints';
import {
  type AnalyticsEventRow,
  createCustomEvent,
  createPageHitEvent,
  createRivalTenant,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type StepRow = {
  step: number | string;
  sessions: number | string;
  percent_of_start: number | null;
  percent_of_previous: number | null;
  dropped_sessions: number | string;
  bar_percent: number;
  previous_sessions?: number | string;
  previous_percent_of_start?: number | null;
  percent_of_start_change?: number | null;
  sessions_change?: number | string;
  sessions_growth_percent?: number | null;
};

type Step =
  | {
      readonly events: readonly {
        readonly op: string;
        readonly values: readonly string[];
        readonly not: boolean;
        readonly ignore_case: boolean;
      }[];
    }
  | { readonly event: string }
  | { readonly path: string };

type Touch =
  | { readonly event: string; readonly payload?: Record<string, unknown> }
  | { readonly page: string };

const DAY_MS = 86_400_000;
const dayString = (days: number): string =>
  new Date(Date.now() + days * DAY_MS - 60_000).toISOString().slice(0, 10);

const STEPS_REFUSED =
  /steps must be a list of 2 to 8 steps, each exactly one of a path, an event or a list of event conditions, with no step repeating the one before/;

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const BOT_UA =
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

const PRICING_SIGNUP_DONE: readonly Step[] = [
  { path: '/pricing' },
  { path: '/signup' },
  { event: 'signup_completed' },
];

describe.concurrent('funnel', () => {
  const env = inject('tinybird');

  const session = (
    scope: Scope,
    touches: readonly Touch[],
    extra: { location?: string; userAgent?: string; daysAgo?: number } = {}
  ): readonly AnalyticsEventRow[] => {
    const sessionId = crypto.randomUUID();
    const start = new Date(Date.now() - (extra.daysAgo ?? 0) * DAY_MS);
    return touches.map((touch, index) => {
      const offsetSeconds = index * 30;
      if ('page' in touch)
        return createPageHitEvent({
          ...scope,
          pathname: touch.page,
          sessionId,
          offsetSeconds,
          now: start,
          ...(extra.location === undefined ? {} : { location: extra.location }),
          ...(extra.userAgent === undefined
            ? {}
            : { userAgent: extra.userAgent }),
        });
      return createCustomEvent({
        ...scope,
        action: touch.event,
        payload: touch.payload ?? {},
        sessionId,
        now: new Date(start.getTime() + offsetSeconds * 1000),
      });
    });
  };

  const funnelOf = (
    scope: Scope,
    steps: readonly Step[],
    isReady: (rows: readonly StepRow[]) => boolean,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<StepRow>(env, 'funnel', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          steps: JSON.stringify(steps),
          ...params,
        }),
      isReady
    );

  const funnelWithSteps = (scope: Scope) => (steps: string) =>
    pipeRows<StepRow>(env, 'funnel', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      steps,
    });

  const hitsInOneSession = (scope: Scope) => {
    const sessionId = crypto.randomUUID();
    return (pathname: string, location: string, offsetSeconds: number) =>
      createPageHitEvent({
        ...scope,
        pathname,
        location,
        sessionId,
        offsetSeconds,
      });
  };

  const sessionsPerStep = (rows: readonly StepRow[]) =>
    rows.map(row => [Number(row.step), Number(row.sessions)]);
  const startedWith = (count: number) => (rows: readonly StepRow[]) =>
    rows.length > 0 && Number(rows[0]?.sessions) >= count;

  it('counts the sessions that reach each step in order, whatever they did in between', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [
        { page: '/pricing' },
        { page: '/docs' },
        { page: '/signup' },
        { event: 'signup_completed' },
      ]),
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }]),
      ...session(scope, [{ page: '/pricing' }, { page: '/about' }]),
    ]);

    const rows = await funnelOf(scope, PRICING_SIGNUP_DONE, startedWith(3));

    expect(sessionsPerStep(rows)).toEqual([
      [1, 3],
      [2, 2],
      [3, 1],
    ]);
  });

  it('does not credit a step that happened before the step it follows', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/signup' }, { page: '/pricing' }]),
    ]);

    const rows = await funnelOf(scope, PRICING_SIGNUP_DONE, startedWith(1));

    expect(sessionsPerStep(rows)).toEqual([
      [1, 1],
      [2, 0],
      [3, 0],
    ]);
  });

  it('shows a step nobody reached, and leaves out sessions that never started the funnel', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }]),
      ...session(scope, [{ page: '/signup' }, { event: 'signup_completed' }]),
    ]);

    const rows = await funnelOf(scope, PRICING_SIGNUP_DONE, startedWith(1));

    expect(sessionsPerStep(rows)).toEqual([
      [1, 1],
      [2, 0],
      [3, 0],
    ]);
  });

  it('matches a step on an event pattern as goals do', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }, { event: 'Checkout_Paid' }]),
      ...session(scope, [{ page: '/pricing' }, { event: 'checkout_failed' }]),
      ...session(scope, [{ page: '/pricing' }, { event: 'checkout_done' }]),
    ]);

    const rows = await funnelOf(
      scope,
      [
        { path: '/pricing' },
        {
          events: [
            {
              op: 'starts_with',
              values: ['checkout_'],
              not: false,
              ignore_case: true,
            },
            {
              op: 'contains',
              values: ['failed'],
              not: true,
              ignore_case: false,
            },
          ],
        },
      ],
      startedWith(3)
    );

    expect(sessionsPerStep(rows)).toEqual([
      [1, 3],
      [2, 2],
    ]);
  });

  it('treats a page with and without a trailing slash as the same step', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing/' }, { page: '/signup' }]),
    ]);

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup/' }],
      startedWith(1)
    );

    expect(sessionsPerStep(rows)).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it('gives each step its share of the start, its share of the step before, and the sessions lost', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [
        { page: '/pricing' },
        { page: '/signup' },
        { event: 'signup_completed' },
      ]),
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }]),
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }]),
      ...session(scope, [{ page: '/pricing' }]),
    ]);

    const rows = await funnelOf(scope, PRICING_SIGNUP_DONE, startedWith(4));

    expect(
      rows.map(row => ({
        step: Number(row.step),
        percent_of_start: row.percent_of_start,
        percent_of_previous: row.percent_of_previous,
        dropped_sessions: Number(row.dropped_sessions),
        bar_percent: row.bar_percent,
      }))
    ).toEqual([
      {
        step: 1,
        percent_of_start: 100,
        percent_of_previous: null,
        dropped_sessions: 0,
        bar_percent: 100,
      },
      {
        step: 2,
        percent_of_start: 75,
        percent_of_previous: 75,
        dropped_sessions: 1,
        bar_percent: 75,
      },
      {
        step: 3,
        percent_of_start: 25,
        percent_of_previous: 33.33,
        dropped_sessions: 2,
        bar_percent: 25,
      },
    ]);
  });

  it('compares each step with the period before, in sessions and in points of the start', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }]),
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }]),
      ...session(scope, [{ page: '/pricing' }], { daysAgo: 8 }),
      ...session(scope, [{ page: '/pricing' }], { daysAgo: 8 }),
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }], {
        daysAgo: 8,
      }),
    ]);

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      r => startedWith(2)(r) && Number(r[0]?.previous_sessions) >= 3,
      {
        date_from: dayString(-6),
        date_to: dayString(0),
        include_previous_period: 'true',
        compare_from: dayString(-13),
        compare_to: dayString(-7),
      }
    );

    expect(
      rows.map(row => ({
        step: Number(row.step),
        sessions: Number(row.sessions),
        previous_sessions: Number(row.previous_sessions),
        previous_percent_of_start: row.previous_percent_of_start,
        percent_of_start_change: row.percent_of_start_change,
        sessions_change: Number(row.sessions_change),
        sessions_growth_percent: row.sessions_growth_percent,
      }))
    ).toEqual([
      {
        step: 1,
        sessions: 2,
        previous_sessions: 3,
        previous_percent_of_start: 100,
        percent_of_start_change: 0,
        sessions_change: -1,
        sessions_growth_percent: -33.33,
      },
      {
        step: 2,
        sessions: 2,
        previous_sessions: 1,
        previous_percent_of_start: 33.33,
        percent_of_start_change: 66.67,
        sessions_change: 1,
        sessions_growth_percent: 100,
      },
    ]);
  });

  it('judges each period on its own events, so comparing never moves a session out of the current range', async () => {
    const scope = createScope();
    const midnight = new Date(
      `${new Date().toISOString().slice(0, 10)}T00:00:00Z`
    );
    const today = midnight.toISOString().slice(0, 10);
    const yesterday = new Date(midnight.getTime() - DAY_MS)
      .toISOString()
      .slice(0, 10);
    const sessionId = crypto.randomUUID();
    const at = (pathname: string, secondsFromMidnight: number) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        now: new Date(midnight.getTime() + 60_000 + secondsFromMidnight * 1000),
      });
    await ingestEvents(env, [
      at('/pricing', -30),
      at('/pricing', 30),
      at('/signup', 60),
    ]);
    const steps = [{ path: '/pricing' }, { path: '/signup' }];
    const day = { date_from: today, date_to: today };

    const alone = await funnelOf(scope, steps, startedWith(1), day);
    const compared = await funnelOf(scope, steps, startedWith(1), {
      ...day,
      include_previous_period: 'true',
      compare_from: yesterday,
      compare_to: yesterday,
    });

    expect(sessionsPerStep(alone)).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(
      compared.map(row => [
        Number(row.step),
        Number(row.sessions),
        Number(row.previous_sessions),
      ])
    ).toEqual([
      [1, 1, 1],
      [2, 1, 0],
    ]);
  });

  it('counts a session in both periods when the compared window overlaps the range, as comparing with the week before does', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }], {
        daysAgo: 10,
      }),
    ]);

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      r => startedWith(1)(r) && Number(r[0]?.previous_sessions) >= 1,
      {
        date_from: dayString(-13),
        date_to: dayString(0),
        include_previous_period: 'true',
        compare_from: dayString(-20),
        compare_to: dayString(-7),
      }
    );

    expect(
      rows.map(row => [
        Number(row.step),
        Number(row.sessions),
        Number(row.previous_sessions),
      ])
    ).toEqual([
      [1, 1, 1],
      [2, 1, 1],
    ]);
  });

  it('narrows the funnel to sessions that arrived from the filtered country', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }], {
        location: 'ES',
      }),
      ...session(scope, [{ page: '/pricing' }], { location: 'ES' }),
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }], {
        location: 'US',
      }),
    ]);

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      startedWith(2),
      { location: 'ES' }
    );

    expect(sessionsPerStep(rows)).toEqual([
      [1, 2],
      [2, 1],
    ]);
  });

  it('judges a session by the country it arrived from, even when it moves on', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/pricing',
        sessionId,
        location: 'ES',
      }),
      createPageHitEvent({
        ...scope,
        pathname: '/signup',
        sessionId,
        location: 'US',
        offsetSeconds: 30,
      }),
    ]);
    const steps = [{ path: '/pricing' }, { path: '/signup' }];

    const arrivedFrom = await funnelOf(scope, steps, startedWith(1), {
      location: 'ES',
    });
    const movedTo = await pipeRows<StepRow>(env, 'funnel', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      steps: JSON.stringify(steps),
      location: 'US',
    });

    expect(sessionsPerStep(arrivedFrom)).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(sessionsPerStep(movedTo)).toEqual([
      [1, 0],
      [2, 0],
    ]);
  });

  it('narrows the funnel to sessions on the filtered device', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }], {
        userAgent: MOBILE_UA,
      }),
      ...session(scope, [{ page: '/pricing' }]),
    ]);

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      startedWith(1),
      { device: 'mobile-ios' }
    );

    expect(sessionsPerStep(rows)).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it('leaves bots out unless asked to include them', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }]),
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }], {
        userAgent: BOT_UA,
      }),
    ]);
    const steps = [{ path: '/pricing' }, { path: '/signup' }];

    const withBots = await funnelOf(scope, steps, startedWith(2), {
      include_bots: '1',
    });
    const humans = await funnelOf(scope, steps, startedWith(1));

    expect(sessionsPerStep(withBots)).toEqual([
      [1, 2],
      [2, 2],
    ]);
    expect(sessionsPerStep(humans)).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it("never counts another tenant's sessions on the same domain", async () => {
    const scope = createScope();
    const rival = createRivalTenant(scope);
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }]),
      ...session(rival, [{ page: '/pricing' }, { page: '/signup' }]),
    ]);
    await funnelOf(
      rival,
      [{ path: '/pricing' }, { path: '/signup' }],
      startedWith(1)
    );

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      startedWith(1)
    );

    expect(sessionsPerStep(rows)).toEqual([
      [1, 1],
      [2, 0],
    ]);
  });

  it('uses the same limits as the dashboard validator', () => {
    expect([
      FUNNEL_MIN_STEPS,
      FUNNEL_MAX_STEPS,
      FUNNEL_STEPS_MAX_LENGTH,
      FUNNEL_MAX_RANGE_DAYS,
    ]).toEqual([
      MIN_FUNNEL_STEPS,
      MAX_FUNNEL_STEPS,
      MAX_STEPS_PARAM_LENGTH,
      PROXY_MAX_RANGE_DAYS,
    ]);
  });

  it('judges a session by its first touch even when that touch is no step', async () => {
    const scope = createScope();
    const hit = hitsInOneSession(scope);
    await ingestEvents(env, [
      hit('/blog', 'FR', 0),
      hit('/pricing', 'US', 30),
      hit('/signup', 'US', 60),
    ]);
    const steps = [{ path: '/pricing' }, { path: '/signup' }];

    const fromFrance = await funnelOf(scope, steps, startedWith(1), {
      location: 'FR',
    });
    const fromUs = await pipeRows<StepRow>(env, 'funnel', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      steps: JSON.stringify(steps),
      location: 'US',
    });

    expect(sessionsPerStep(fromFrance)).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(sessionsPerStep(fromUs)).toEqual([
      [1, 0],
      [2, 0],
    ]);
  });

  it('never joins steps taken in different sessions, nor counts events without a session', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }]),
      ...session(scope, [{ page: '/signup' }]),
      createPageHitEvent({ ...scope, pathname: '/pricing', sessionId: '' }),
      createPageHitEvent({
        ...scope,
        pathname: '/signup',
        sessionId: '',
        offsetSeconds: 30,
      }),
    ]);

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      startedWith(1)
    );

    expect(sessionsPerStep(rows)).toEqual([
      [1, 1],
      [2, 0],
    ]);
  });

  it('answers a funnel nobody started with a row per step and no shares', async () => {
    const scope = createScope();

    const rows = await pipeRows<StepRow>(env, 'funnel', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      steps: JSON.stringify(PRICING_SIGNUP_DONE),
    });

    expect(rows).toEqual(
      [1, 2, 3].map(step => ({
        step,
        sessions: 0,
        percent_of_start: null,
        percent_of_previous: null,
        dropped_sessions: 0,
        bar_percent: 0,
      }))
    );
  });

  it('counts all eight steps of the longest funnel', async () => {
    const scope = createScope();
    const pages = Array.from({ length: 8 }, (_, index) => `/step-${index + 1}`);
    await ingestEvents(env, [
      ...session(
        scope,
        pages.map(page => ({ page }))
      ),
      ...session(
        scope,
        pages.slice(0, 5).map(page => ({ page }))
      ),
    ]);

    const rows = await funnelOf(
      scope,
      pages.map(path => ({ path })),
      startedWith(2)
    );

    expect(sessionsPerStep(rows)).toEqual([
      [1, 2],
      [2, 2],
      [3, 2],
      [4, 2],
      [5, 2],
      [6, 1],
      [7, 1],
      [8, 1],
    ]);
  });

  it('judges a session by the first country it is known to arrive from, past touches with no country', async () => {
    const scope = createScope();
    const hit = hitsInOneSession(scope);
    await ingestEvents(env, [
      hit('/pricing', '', 0),
      hit('/signup', 'ES', 30),
      hit('/done', 'US', 60),
    ]);
    const steps = [{ path: '/pricing' }, { path: '/signup' }];

    const fromSpain = await funnelOf(scope, steps, startedWith(1), {
      location: 'ES',
    });
    const fromUs = await pipeRows<StepRow>(env, 'funnel', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      steps: JSON.stringify(steps),
      location: 'US',
    });

    expect(sessionsPerStep(fromSpain)).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(sessionsPerStep(fromUs)).toEqual([
      [1, 0],
      [2, 0],
    ]);
  });

  it('puts an event at the first instant of a window in it, and one at its exclusive end outside it', async () => {
    const scope = createScope();
    const HOUR_MS = 3_600_000;
    const end = new Date(
      `${new Date().toISOString().slice(0, 13)}:00:00Z`
    ).getTime();
    const start = end - 2 * HOUR_MS;
    const previousStart = start - 2 * HOUR_MS;
    const startedAt = (ms: number) =>
      createPageHitEvent({
        ...scope,
        pathname: '/pricing',
        sessionId: crypto.randomUUID(),
        now: new Date(ms + 60_000),
      });
    await ingestEvents(env, [
      startedAt(previousStart - 1000),
      startedAt(previousStart),
      startedAt(start - 1000),
      startedAt(start),
      startedAt(end - 1000),
      startedAt(end),
    ]);
    const iso = (ms: number) => new Date(ms).toISOString();

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      r => startedWith(2)(r) && Number(r[0]?.previous_sessions) >= 2,
      {
        from_at: iso(start),
        to_at: iso(end),
        compare_from_at: iso(previousStart),
        compare_to_at: iso(start),
      }
    );

    expect(
      rows.map(row => [
        Number(row.step),
        Number(row.sessions),
        Number(row.previous_sessions),
      ])
    ).toEqual([
      [1, 2, 2],
      [2, 0, 0],
    ]);
  });

  it('answers a compared funnel nobody started this period with the start lost and no shares', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, [{ page: '/pricing' }, { page: '/signup' }], {
        daysAgo: 9,
      }),
    ]);

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      r => Number(r[0]?.previous_sessions) >= 1,
      {
        date_from: dayString(-6),
        date_to: dayString(0),
        compare_from: dayString(-13),
        compare_to: dayString(-7),
      }
    );

    expect(
      rows.map(row => ({
        step: Number(row.step),
        sessions: Number(row.sessions),
        percent_of_start: row.percent_of_start,
        previous_sessions: Number(row.previous_sessions),
        previous_percent_of_start: row.previous_percent_of_start,
        percent_of_start_change: row.percent_of_start_change,
        sessions_change: Number(row.sessions_change),
        sessions_growth_percent: row.sessions_growth_percent,
      }))
    ).toEqual([
      {
        step: 1,
        sessions: 0,
        percent_of_start: null,
        previous_sessions: 1,
        previous_percent_of_start: 100,
        percent_of_start_change: null,
        sessions_change: -1,
        sessions_growth_percent: -100,
      },
      {
        step: 2,
        sessions: 0,
        percent_of_start: null,
        previous_sessions: 1,
        previous_percent_of_start: 100,
        percent_of_start_change: null,
        sessions_change: -1,
        sessions_growth_percent: -100,
      },
    ]);
  });

  it('judges one session on the events each period holds, when it has events only before, in both, and only in the range', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const hit = (pathname: string, daysAgo: number) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        now: new Date(Date.now() - daysAgo * DAY_MS),
      });
    await ingestEvents(env, [
      hit('/pricing', 17),
      hit('/signup', 10),
      hit('/done', 2),
    ]);
    const overlapping = {
      date_from: dayString(-13),
      date_to: dayString(0),
      compare_from: dayString(-20),
      compare_to: dayString(-7),
    };
    const perPeriod = (rows: readonly StepRow[]) =>
      rows.map(row => [
        Number(row.step),
        Number(row.sessions),
        Number(row.previous_sessions),
      ]);

    const fromPricing = await funnelOf(
      scope,
      PRICING_SIGNUP_DONE.slice(0, 2).concat([{ path: '/done' }]),
      r => Number(r[0]?.previous_sessions) >= 1,
      overlapping
    );
    const fromSignup = await funnelOf(
      scope,
      [{ path: '/signup' }, { path: '/done' }],
      r => startedWith(1)(r) && Number(r[0]?.previous_sessions) >= 1,
      overlapping
    );

    expect(perPeriod(fromPricing)).toEqual([
      [1, 0, 1],
      [2, 0, 1],
      [3, 0, 0],
    ]);
    expect(perPeriod(fromSignup)).toEqual([
      [1, 1, 1],
      [2, 1, 0],
    ]);
  });

  it('covers at most 366 days, so one request cannot scan years of events', async () => {
    const scope = createScope();
    const range = (days: number) =>
      pipeRows<StepRow>(env, 'funnel', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        steps: JSON.stringify(PRICING_SIGNUP_DONE),
        date_from: dayString(1 - days),
        date_to: dayString(0),
      });

    await expect(range(366)).resolves.toHaveLength(3);
    await expect(range(367)).rejects.toThrow(/366 days/);
  });

  it('keeps a conversion more than 366 days after its start when the 366 local days gain an hour from the clock going back', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const at = (pathname: string, instant: string) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        now: new Date(new Date(instant).getTime() + 60_000),
      });
    await ingestEvents(env, [
      at('/pricing', '2025-11-01T04:00:30Z'),
      at('/signup', '2026-11-02T04:45:00Z'),
    ]);

    const rows = await funnelOf(
      scope,
      [{ path: '/pricing' }, { path: '/signup' }],
      startedWith(1),
      {
        date_from: '2025-11-01',
        date_to: '2026-11-01',
        tz: 'America/New_York',
      }
    );

    expect(sessionsPerStep(rows)).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it('measures an exact window in time, so a year and an hour is too long', async () => {
    const scope = createScope();
    const end = new Date(
      `${new Date().toISOString().slice(0, 13)}:00:00Z`
    ).getTime();
    const window = (seconds: number) =>
      pipeRows<StepRow>(env, 'funnel', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        steps: JSON.stringify(PRICING_SIGNUP_DONE),
        from_at: new Date(end - seconds * 1000).toISOString(),
        to_at: new Date(end).toISOString(),
      });

    await expect(window(366 * 86_400)).resolves.toHaveLength(3);
    await expect(window(366 * 86_400 + 3600)).rejects.toThrow(/366 days/);
  });

  it('counts an emoji once, as the dashboard does, in a path and in the whole list of steps', async () => {
    const funnel = funnelWithSteps(createScope());
    const longest = `/${'😀'.repeat(199)}`;
    const list = JSON.stringify([{ path: longest }, { path: '/b' }]);
    const padded = (length: number) =>
      `${list}${' '.repeat(length - [...list].length)}`;

    await expect(funnel(list)).resolves.toHaveLength(2);
    await expect(
      funnel(JSON.stringify([{ path: `${longest}😀` }, { path: '/b' }]))
    ).rejects.toThrow(STEPS_REFUSED);
    await expect(funnel(padded(FUNNEL_STEPS_MAX_LENGTH))).resolves.toHaveLength(
      2
    );
    await expect(funnel(padded(FUNNEL_STEPS_MAX_LENGTH + 1))).rejects.toThrow(
      new RegExp(
        `steps must be at most ${String(FUNNEL_STEPS_MAX_LENGTH)} characters`
      )
    );
  });

  it('takes a path the dashboard takes, counting characters rather than bytes', async () => {
    const scope = createScope();
    const longest = `/${'é'.repeat(199)}`;

    await expect(
      pipeRows<StepRow>(env, 'funnel', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        steps: JSON.stringify([{ path: longest }, { path: '/b' }]),
      })
    ).resolves.toHaveLength(2);
  });

  describe('refuses steps it cannot judge', () => {
    const refused = funnelWithSteps(createScope());

    it.each([
      ['a single step', JSON.stringify([{ path: '/a' }])],
      [
        'more than eight steps',
        JSON.stringify(
          Array.from({ length: 9 }, (_, index) => ({ path: `/p${index}` }))
        ),
      ],
      [
        'a step with two kinds',
        JSON.stringify([{ path: '/a', event: 'x' }, { path: '/b' }]),
      ],
      [
        'a step of an unknown kind',
        JSON.stringify([{ page: '/a' }, { path: '/b' }]),
      ],
      [
        'a step that repeats the one before',
        JSON.stringify([{ path: '/a' }, { path: '/a' }]),
      ],
      ['text that is not a list', '{"path":"/a"}'],
      [
        'an event step that repeats the one before with other spacing',
        '[{"event":"signup"},{ "event" : "signup" }]',
      ],
      [
        'conditions that repeat the step before in another order',
        JSON.stringify([
          {
            events: [
              {
                op: 'starts_with',
                values: ['checkout_', 'cart_'],
                not: false,
                ignore_case: true,
              },
              {
                op: 'ends_with',
                values: ['_test'],
                not: true,
                ignore_case: false,
              },
            ],
          },
          {
            events: [
              {
                not: true,
                ignore_case: false,
                values: ['_test'],
                op: 'ends_with',
              },
              {
                ignore_case: true,
                not: false,
                op: 'starts_with',
                values: ['cart_', 'checkout_'],
              },
            ],
          },
        ]),
      ],
    ])('%s', async (_label, steps) => {
      await expect(refused(steps)).rejects.toThrow(STEPS_REFUSED);
    });

    it.each([
      ['op', { op: 'starts_with' }],
      ['values', { values: ['signup_done'] }],
      ['not', { not: true }],
      ['ignore_case', { ignore_case: true }],
    ])(
      'takes adjacent condition steps that differ only in %s',
      async (_field, change) => {
        const condition = {
          op: 'equals',
          values: ['signup'],
          not: false,
          ignore_case: false,
        };
        await expect(
          refused(
            JSON.stringify([
              { events: [condition] },
              { events: [{ ...condition, ...change }] },
            ])
          )
        ).resolves.toHaveLength(2);
      }
    );
  });
});
