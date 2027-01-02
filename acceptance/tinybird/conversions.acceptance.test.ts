import { describe, expect, inject, it } from 'vitest';

import {
  MAX_CONDITIONS,
  MAX_MATCH_PARAM_LENGTH,
  MAX_VALUE_LENGTH,
  MAX_VALUES,
} from '../../apps/dashboard/src/lib/event-match';
import {
  GOAL_EVENT_MATCH_MAX_CONDITIONS,
  GOAL_EVENT_MATCH_MAX_LENGTH,
  GOAL_EVENT_MATCH_MAX_VALUE_LENGTH,
  GOAL_EVENT_MATCH_MAX_VALUES,
} from '../../apps/tinybird/src/endpoints';
import {
  createCustomEvent,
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

type ConversionRow = {
  channel: string;
  sessions: number | string;
  conversions: number | string;
  conversion_rate_percent: number | string;
};

const GOAL = '/welcome/done';
const MINUTE_S = 60;
const GOAL_EVENT_NAME = 'signup_completed';

describe.concurrent('conversions pipe', () => {
  const env = inject('tinybird');
  const conversions = (
    scope: Scope,
    minRows: number,
    goalPath = GOAL,
    params: Record<string, string> = {}
  ) =>
    waitForPipeRows<ConversionRow>(
      env,
      'conversions',
      {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        goal_path: goalPath,
        ...params,
      },
      minRows
    );
  const byChannel = (rows: readonly ConversionRow[]) =>
    Object.fromEntries(
      rows.map(row => [
        row.channel,
        {
          sessions: Number(row.sessions),
          conversions: Number(row.conversions),
        },
      ])
    );
  const rateByChannel = (rows: readonly ConversionRow[]) =>
    Object.fromEntries(
      rows.map(row => [row.channel, Number(row.conversion_rate_percent)])
    );
  const hit = (
    scope: Scope,
    pathname: string,
    sessionId: string,
    extra: Record<string, unknown> = {}
  ) => createPageHitEvent({ ...scope, pathname, sessionId, ...extra });
  const session = (name: string) => `${name}-${crypto.randomUUID()}`;
  const paid = { utm: { utm_medium: 'cpc' } };
  const email = { utm: { utm_medium: 'email' } };

  it('counts the sessions that reached the goal page, per channel, with their rate', async () => {
    const scope = createScope();
    const [won, lost, mail, direct] = [
      session('won'),
      session('lost'),
      session('mail'),
      session('direct'),
    ] as const;
    await ingestEvents(env, [
      hit(scope, '/', won, { ...paid, offsetSeconds: 0 }),
      hit(scope, GOAL, won, { offsetSeconds: 30 }),
      hit(scope, '/', lost, paid),
      hit(scope, '/', mail, email),
      hit(scope, '/', direct),
    ]);

    const rows = await conversions(scope, 3);

    expect(byChannel(rows)).toEqual({
      Paid: { sessions: 2, conversions: 1 },
      Email: { sessions: 1, conversions: 0 },
      Direct: { sessions: 1, conversions: 0 },
    });
    expect(rateByChannel(rows)).toEqual({ Paid: 50, Email: 0, Direct: 0 });
  });

  it('counts a visit once however many times it reaches the goal page', async () => {
    const scope = createScope();
    const who = session('repeat');
    await ingestEvents(env, [
      hit(scope, '/', who, { ...paid, offsetSeconds: 0 }),
      hit(scope, GOAL, who, { offsetSeconds: 10 }),
      hit(scope, GOAL, who, { offsetSeconds: 20 }),
    ]);

    const rows = await conversions(scope, 1);

    expect(byChannel(rows)).toEqual({ Paid: { sessions: 1, conversions: 1 } });
  });

  it('matches the goal page with or without a trailing slash, and only exactly', async () => {
    const scope = createScope();
    const [slash, longer, parent] = [
      session('slash'),
      session('longer'),
      session('parent'),
    ] as const;
    await ingestEvents(env, [
      hit(scope, `${GOAL}/`, slash, paid),
      hit(scope, `${GOAL}-later`, longer, paid),
      hit(scope, '/welcome', parent, paid),
    ]);

    const rows = await conversions(scope, 1);

    expect(byChannel(rows)).toEqual({ Paid: { sessions: 3, conversions: 1 } });
  });

  it('credits a later visit that converts to the first campaign, not a later or the last one', async () => {
    const scope = createScope();
    const who = { visitorId: 'v-1', idMode: 'daily_proxy' };
    await ingestEvents(env, [
      hit(scope, '/', session('first'), {
        ...who,
        ...email,
        offsetSeconds: -80 * MINUTE_S,
      }),
      hit(scope, '/', session('second'), {
        ...who,
        ...paid,
        offsetSeconds: -50 * MINUTE_S,
      }),
      hit(scope, GOAL, session('third'), {
        ...who,
        offsetSeconds: -5 * MINUTE_S,
      }),
    ]);

    const rows = await conversions(scope, 2);

    expect(byChannel(rows)).toEqual({
      Email: { sessions: 2, conversions: 1 },
      Paid: { sessions: 1, conversions: 0 },
    });
  });

  it.each([
    ['a space', '/book now/done'],
    ['a quote', "/it's/done"],
    ['non-ascii letters', '/café/done'],
  ])('matches a goal page containing %s', async (_label, goalPath) => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, goalPath, session('hit'), paid),
      hit(scope, '/elsewhere', session('miss'), paid),
    ]);

    const rows = await conversions(scope, 1, goalPath);

    expect(byChannel(rows)).toEqual({ Paid: { sessions: 2, conversions: 1 } });
  });

  it('matches a browser-encoded page when the goal is written readable', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, '/caf%C3%A9/done', session('hit'), paid),
      hit(scope, '/elsewhere', session('miss'), paid),
    ]);

    const rows = await conversions(scope, 1, '/café/done');

    expect(byChannel(rows)).toEqual({ Paid: { sessions: 2, conversions: 1 } });
  });

  it('does not mistake a malformed stored path for the home page', async () => {
    const scope = createScope();
    await ingestEvents(env, [hit(scope, '/100%/done', session('odd'), paid)]);

    const rows = await conversions(scope, 1, '/');

    expect(byChannel(rows)).toEqual({ Paid: { sessions: 1, conversions: 0 } });
  });

  it('treats an injection attempt in the goal page as plain text', async () => {
    const scope = createScope();
    await ingestEvents(env, [hit(scope, '/', session('visit'), paid)]);

    const rows = await conversions(scope, 1, "/x' OR '1'='1");

    expect(byChannel(rows)).toEqual({ Paid: { sessions: 1, conversions: 0 } });
  });

  it('keeps one tenant’s conversions out of another’s, even on the same domain', async () => {
    const mine = createScope();
    const rival = createRivalTenant(mine);
    await ingestEvents(env, [
      hit(mine, '/', session('mine')),
      hit(rival, GOAL, session('theirs'), paid),
    ]);

    const rows = await conversions(mine, 1);

    expect(byChannel(rows)).toEqual({
      Direct: { sessions: 1, conversions: 0 },
    });
  });

  it('shows nothing for a tenant that has no sessions', async () => {
    const scope = createScope();

    const rows = await pipeRows<ConversionRow>(env, 'conversions', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      goal_path: GOAL,
    });

    expect(rows).toEqual([]);
  });

  it('refuses a request that names no goal page', async () => {
    const scope = createScope();

    await expect(
      pipeRows<ConversionRow>(env, 'conversions', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
      })
    ).rejects.toThrow(/goal_path/);
  });

  it('lists the channel with the most conversions first', async () => {
    const scope = createScope();
    const won = session('won');
    const mail = session('mail');
    await ingestEvents(env, [
      hit(scope, '/', session('lost-1'), paid),
      hit(scope, '/', session('lost-2'), paid),
      hit(scope, '/', session('lost-3'), paid),
      hit(scope, '/', mail, { ...email, offsetSeconds: 0 }),
      hit(scope, GOAL, mail, { offsetSeconds: 10 }),
      hit(scope, '/', won, { ...email, offsetSeconds: 0 }),
      hit(scope, GOAL, won, { offsetSeconds: 10 }),
    ]);

    const rows = await conversions(scope, 2);

    expect(rows.map(row => row.channel)).toEqual(['Email', 'Paid']);
  });

  describe('the dashboard filters', () => {
    type SummaryRow = {
      sessions: number | string;
      conversions: number | string;
    };
    const IPHONE =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    const FIREFOX =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0';
    const GOAL_EVENT = 'signup_completed';
    const params = (scope: Scope, extra: Record<string, string>) => ({
      tenant_id: scope.tenantId,
      domain: scope.domain,
      goal_event: GOAL_EVENT,
      ...extra,
    });
    const settled = (scope: Scope, sessions: number) =>
      waitForRow(
        () =>
          pipeRows<SummaryRow>(env, 'conversion_summary', params(scope, {})),
        rows => Number(rows[0]?.sessions) === sessions
      );
    const filteredSummary = async (
      scope: Scope,
      filter: Record<string, string>
    ) => {
      const [row] = await pipeRows<SummaryRow>(
        env,
        'conversion_summary',
        params(scope, filter)
      );
      return {
        sessions: Number(row?.sessions),
        conversions: Number(row?.conversions),
      };
    };
    const filteredChannels = async (
      scope: Scope,
      filter: Record<string, string>
    ) =>
      byChannel(
        await pipeRows<ConversionRow>(env, 'conversions', params(scope, filter))
      );
    const reached = (
      scope: Scope,
      sessionId: string,
      payload: Record<string, unknown> = {}
    ) =>
      createCustomEvent({ ...scope, action: GOAL_EVENT, sessionId, payload });

    it('counts only the sessions from the chosen country', async () => {
      const scope = createScope();
      const [es, fr] = [session('es'), session('fr')] as const;
      await ingestEvents(env, [
        hit(scope, '/', es, { ...paid, location: 'ES' }),
        reached(scope, es, { location: 'ES' }),
        hit(scope, '/', fr, { ...paid, location: 'FR' }),
        reached(scope, fr, { location: 'FR' }),
        hit(scope, '/', session('es-lost'), { ...paid, location: 'ES' }),
      ]);
      await settled(scope, 3);

      expect(await filteredSummary(scope, { location: 'ES' })).toEqual({
        sessions: 2,
        conversions: 1,
      });
      expect(await filteredChannels(scope, { location: 'ES' })).toEqual({
        Paid: { sessions: 2, conversions: 1 },
      });
    });

    it('counts only the sessions from the chosen device', async () => {
      const scope = createScope();
      const [phone, desktop] = [session('phone'), session('desktop')] as const;
      await ingestEvents(env, [
        hit(scope, '/', phone, { ...paid, userAgent: IPHONE }),
        reached(scope, phone, { user_agent: IPHONE }),
        hit(scope, '/', desktop, { ...paid, userAgent: FIREFOX }),
        reached(scope, desktop, { user_agent: FIREFOX }),
        hit(scope, '/', session('desktop-lost'), {
          ...paid,
          userAgent: FIREFOX,
        }),
      ]);
      await settled(scope, 3);

      expect(await filteredSummary(scope, { device: 'mobile-ios' })).toEqual({
        sessions: 1,
        conversions: 1,
      });
      expect(await filteredSummary(scope, { device: 'desktop' })).toEqual({
        sessions: 2,
        conversions: 1,
      });
    });

    it('counts only the sessions from the chosen browser', async () => {
      const scope = createScope();
      const [fox, safari] = [session('fox'), session('safari')] as const;
      await ingestEvents(env, [
        hit(scope, '/', fox, { ...paid, userAgent: FIREFOX }),
        reached(scope, fox, { user_agent: FIREFOX }),
        hit(scope, '/', safari, { ...paid, userAgent: IPHONE }),
      ]);
      await settled(scope, 2);

      expect(await filteredSummary(scope, { browser: 'firefox' })).toEqual({
        sessions: 1,
        conversions: 1,
      });
      expect(await filteredSummary(scope, { browser: 'safari' })).toEqual({
        sessions: 1,
        conversions: 0,
      });
    });

    it('applies every chosen filter together', async () => {
      const scope = createScope();
      const [both, wrongDevice, wrongCountry] = [
        session('both'),
        session('device'),
        session('country'),
      ] as const;
      await ingestEvents(env, [
        hit(scope, '/', both, { ...paid, location: 'ES', userAgent: IPHONE }),
        reached(scope, both, { location: 'ES', user_agent: IPHONE }),
        hit(scope, '/', wrongDevice, {
          ...paid,
          location: 'ES',
          userAgent: FIREFOX,
        }),
        reached(scope, wrongDevice, { location: 'ES', user_agent: FIREFOX }),
        hit(scope, '/', wrongCountry, {
          ...paid,
          location: 'FR',
          userAgent: IPHONE,
        }),
        reached(scope, wrongCountry, { location: 'FR', user_agent: IPHONE }),
      ]);
      await settled(scope, 3);

      expect(
        await filteredSummary(scope, { location: 'ES', device: 'mobile-ios' })
      ).toEqual({ sessions: 1, conversions: 1 });
    });

    it('does not bring a filtered-out session back through its events', async () => {
      const scope = createScope();
      const fr = session('fr');
      await ingestEvents(env, [
        hit(scope, '/', fr, { ...paid, location: 'FR' }),
        reached(scope, fr, { location: 'FR' }),
      ]);
      await settled(scope, 1);

      expect(await filteredSummary(scope, { location: 'ES' })).toEqual({
        sessions: 0,
        conversions: 0,
      });
    });

    it('does not bring back a session whose events look like another device', async () => {
      const scope = createScope();
      const phone = session('phone');
      await ingestEvents(env, [
        hit(scope, '/', phone, { ...paid, location: 'ES', userAgent: IPHONE }),
        reached(scope, phone),
      ]);
      await settled(scope, 1);

      expect(await filteredSummary(scope, { device: 'desktop' })).toEqual({
        sessions: 0,
        conversions: 0,
      });
      expect(await filteredSummary(scope, { browser: 'Unknown' })).toEqual({
        sessions: 0,
        conversions: 0,
      });
    });

    it('filters a session that sent only events by what those events carry', async () => {
      const scope = createScope();
      const [fr, es] = [session('fr'), session('es')] as const;
      await ingestEvents(env, [
        reached(scope, fr, { location: 'FR', user_agent: IPHONE }),
        reached(scope, es, { location: 'ES', user_agent: FIREFOX }),
      ]);
      await settled(scope, 2);

      expect(await filteredSummary(scope, { location: 'FR' })).toEqual({
        sessions: 1,
        conversions: 1,
      });
      expect(await filteredSummary(scope, { device: 'desktop' })).toEqual({
        sessions: 1,
        conversions: 1,
      });
      expect(await filteredSummary(scope, { browser: 'firefox' })).toEqual({
        sessions: 1,
        conversions: 1,
      });
      expect(await filteredSummary(scope, { browser: 'safari' })).toEqual({
        sessions: 1,
        conversions: 1,
      });
      expect(await filteredSummary(scope, { browser: 'chrome' })).toEqual({
        sessions: 0,
        conversions: 0,
      });
    });

    it('applies every chosen filter to a session that sent only events', async () => {
      const scope = createScope();
      const [both, wrongDevice] = [session('both'), session('device')] as const;
      await ingestEvents(env, [
        reached(scope, both, { location: 'ES', user_agent: IPHONE }),
        reached(scope, wrongDevice, { location: 'ES', user_agent: FIREFOX }),
      ]);
      await settled(scope, 2);

      expect(
        await filteredSummary(scope, { location: 'ES', device: 'mobile-ios' })
      ).toEqual({ sessions: 1, conversions: 1 });
    });

    it('counts a crawler session that sent only events when asked for the bot device', async () => {
      const scope = createScope();
      const CRAWLER = 'Mozilla/5.0 (Linux; Android 10) Googlebot/2.1';
      await ingestEvents(env, [
        reached(scope, session('bot'), { user_agent: CRAWLER }),
        reached(scope, session('human'), { user_agent: FIREFOX }),
      ]);
      await waitForRow(
        () =>
          pipeRows<SummaryRow>(
            env,
            'conversion_summary',
            params(scope, { include_bots: '1' })
          ),
        rows => Number(rows[0]?.sessions) === 2
      );

      expect(await filteredSummary(scope, {})).toEqual({
        sessions: 1,
        conversions: 1,
      });
      expect(await filteredSummary(scope, { device: 'bot' })).toEqual({
        sessions: 1,
        conversions: 1,
      });
    });

    it('filters a goal page too', async () => {
      const scope = createScope();
      const [es, fr] = [session('es'), session('fr')] as const;
      await ingestEvents(env, [
        hit(scope, '/', es, { ...paid, location: 'ES' }),
        hit(scope, GOAL, es, { location: 'ES', offsetSeconds: 10 }),
        hit(scope, '/', fr, { ...paid, location: 'FR' }),
        hit(scope, GOAL, fr, { location: 'FR', offsetSeconds: 10 }),
      ]);
      await waitForRow(
        () =>
          pipeRows<SummaryRow>(env, 'conversion_summary', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_path: GOAL,
          }),
        rows => Number(rows[0]?.sessions) === 2
      );

      const [row] = await pipeRows<SummaryRow>(env, 'conversion_summary', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        goal_path: GOAL,
        location: 'FR',
      });

      expect(row).toMatchObject({ sessions: 1, conversions: 1 });
    });
  });

  describe('against a previous period', () => {
    const DAY_MS = 86_400_000;
    const daysFromNow = (days: number): Date =>
      new Date(Date.now() + days * DAY_MS);
    const dayString = (days: number): string =>
      new Date(daysFromNow(days).getTime() - 60_000).toISOString().slice(0, 10);
    const compared = (scope: Scope) => ({
      tenant_id: scope.tenantId,
      domain: scope.domain,
      goal_path: GOAL,
      date_from: dayString(0),
      date_to: dayString(0),
      include_previous_period: 'true',
      compare_from: dayString(-3),
      compare_to: dayString(-3),
    });
    const visit = (
      scope: Scope,
      sessionId: string,
      days: number,
      campaign: Record<string, unknown>,
      converts: boolean
    ) => {
      const now = daysFromNow(days);
      return [
        hit(scope, '/', sessionId, { ...campaign, now }),
        ...(converts
          ? [hit(scope, GOAL, sessionId, { now, offsetSeconds: 10 })]
          : []),
      ];
    };
    const seed = async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...visit(scope, session('c1'), 0, paid, true),
        ...visit(scope, session('c2'), 0, paid, false),
        ...visit(scope, session('c3'), 0, email, true),
        ...visit(scope, session('p1'), -3, paid, true),
        ...visit(scope, session('p2'), -3, paid, false),
        ...visit(scope, session('p3'), -3, paid, false),
        ...visit(scope, session('p4'), -3, paid, false),
        ...visit(scope, session('p5'), -3, {}, false),
      ]);
      const sessionsOn = (days: number) =>
        pipeRows<SummaryRow>(env, 'conversion_summary', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_path: GOAL,
          date_from: dayString(days),
          date_to: dayString(days),
        });
      await waitForRow(
        () => sessionsOn(0),
        rows => Number(rows[0]?.sessions) === 3
      );
      await waitForRow(
        () => sessionsOn(-3),
        rows => Number(rows[0]?.sessions) === 5
      );
      return scope;
    };
    type SummaryRow = Record<string, number | string | null>;

    it('sets the summary against the previous period', async () => {
      const scope = await seed();

      const [row] = await pipeRows<SummaryRow>(
        env,
        'conversion_summary',
        compared(scope)
      );

      expect(row).toMatchObject({
        sessions: 3,
        conversions: 2,
        previous_sessions: 5,
        previous_conversions: 1,
        previous_conversion_rate_percent: 20,
        sessions_change: -2,
        sessions_growth_percent: -40,
        conversions_change: 1,
        conversions_growth_percent: 100,
        conversion_rate_change: 46.67,
      });
    });

    it('sets each channel against its previous period and marks new and gone ones', async () => {
      const scope = await seed();

      const rows = await pipeRows<Record<string, number | string | null>>(
        env,
        'conversions',
        compared(scope)
      );

      expect(
        rows.map(row => ({
          channel: row.channel,
          sessions: Number(row.sessions),
          conversions: Number(row.conversions),
          previous_sessions: Number(row.previous_sessions),
          previous_conversions: Number(row.previous_conversions),
          conversions_change: Number(row.conversions_change),
          status: row.status,
        }))
      ).toEqual([
        {
          channel: 'Paid',
          sessions: 2,
          conversions: 1,
          previous_sessions: 4,
          previous_conversions: 1,
          conversions_change: 0,
          status: '',
        },
        {
          channel: 'Email',
          sessions: 1,
          conversions: 1,
          previous_sessions: 0,
          previous_conversions: 0,
          conversions_change: 1,
          status: 'new',
        },
        {
          channel: 'Direct',
          sessions: 0,
          conversions: 0,
          previous_sessions: 1,
          previous_conversions: 0,
          conversions_change: 0,
          status: 'gone',
        },
      ]);
    });

    it('finds an event goal and applies the filters in the previous period too', async () => {
      const scope = createScope();
      const [now, before] = [daysFromNow(0), daysFromNow(-3)];
      const [cur, prevEs, prevFr] = [
        session('cur'),
        session('prev-es'),
        session('prev-fr'),
      ] as const;
      await ingestEvents(env, [
        hit(scope, '/', cur, { ...paid, location: 'ES', now }),
        createCustomEvent({
          ...scope,
          action: GOAL_EVENT_NAME,
          sessionId: cur,
          payload: { location: 'ES' },
          now,
        }),
        hit(scope, '/', prevEs, { ...paid, location: 'ES', now: before }),
        createCustomEvent({
          ...scope,
          action: GOAL_EVENT_NAME,
          sessionId: prevEs,
          payload: { location: 'ES' },
          now: before,
        }),
        hit(scope, '/', prevFr, { ...paid, location: 'FR', now: before }),
        createCustomEvent({
          ...scope,
          action: GOAL_EVENT_NAME,
          sessionId: prevFr,
          payload: { location: 'FR' },
          now: before,
        }),
      ]);
      const eventGoal = {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        goal_event: GOAL_EVENT_NAME,
        date_from: dayString(0),
        date_to: dayString(0),
        include_previous_period: 'true',
        compare_from: dayString(-3),
        compare_to: dayString(-3),
      };
      await waitForRow(
        () =>
          pipeRows<SummaryRow>(env, 'conversion_summary', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_event: GOAL_EVENT_NAME,
            date_from: dayString(-3),
            date_to: dayString(-3),
          }),
        rows => Number(rows[0]?.sessions) === 2
      );

      const [all] = await pipeRows<SummaryRow>(
        env,
        'conversion_summary',
        eventGoal
      );
      const [spain] = await pipeRows<SummaryRow>(env, 'conversion_summary', {
        ...eventGoal,
        location: 'ES',
      });

      expect(all).toMatchObject({
        previous_sessions: 2,
        previous_conversions: 2,
        conversions_change: -1,
      });
      expect(spain).toMatchObject({
        previous_sessions: 1,
        previous_conversions: 1,
        conversions_change: 0,
      });
    });

    it('leaves the comparison out unless one is asked for', async () => {
      const scope = await seed();

      const [row] = await pipeRows<Record<string, unknown>>(
        env,
        'conversion_summary',
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_path: GOAL,
          date_from: dayString(0),
          date_to: dayString(0),
        }
      );

      expect(row).not.toHaveProperty('previous_sessions');
    });
  });

  describe('summary', () => {
    type SummaryRow = {
      sessions: number | string;
      conversions: number | string;
      conversion_rate_percent: number | string;
    };
    const summary = (scope: Scope, expectedVisits: number) =>
      waitForRow(
        () =>
          pipeRows<SummaryRow>(env, 'conversion_summary', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_path: GOAL,
          }),
        rows => Number(rows[0]?.sessions) === expectedVisits
      ).then(rows => rows[0]);

    it('totals the sessions and conversions of every channel with the overall rate', async () => {
      const scope = createScope();
      const won = session('won');
      await ingestEvents(env, [
        hit(scope, '/', won, { ...paid, offsetSeconds: 0 }),
        hit(scope, GOAL, won, { offsetSeconds: 10 }),
        hit(scope, '/', session('lost'), paid),
        hit(scope, '/', session('mail'), email),
        hit(scope, '/', session('direct')),
      ]);

      const row = await summary(scope, 4);

      expect(row).toMatchObject({
        sessions: 4,
        conversions: 1,
        conversion_rate_percent: 25,
      });
    });

    it('shows zeros for a tenant with no sessions', async () => {
      const scope = createScope();

      const rows = await pipeRows<SummaryRow>(env, 'conversion_summary', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        goal_path: GOAL,
      });

      expect(rows).toEqual([
        {
          sessions: 0,
          denominator: 0,
          conversions: 0,
          conversion_rate_percent: 0,
        },
      ]);
    });
  });
  describe('a goal that is an event instead of a page', () => {
    const GOAL_EVENT = 'signup_completed';
    const happened = (scope: Scope, sessionId: string, action = GOAL_EVENT) =>
      createCustomEvent({ ...scope, action, sessionId });
    const forEvent = (scope: Scope, minRows: number) =>
      waitForPipeRows<ConversionRow>(
        env,
        'conversions',
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event: GOAL_EVENT,
        },
        minRows
      );

    it('counts the sessions that sent the event, per channel, once each', async () => {
      const scope = createScope();
      const [won, lost] = [session('won'), session('lost')] as const;
      await ingestEvents(env, [
        hit(scope, '/', won, paid),
        happened(scope, won),
        happened(scope, won),
        hit(scope, '/', lost, paid),
        happened(scope, lost, 'something_else'),
      ]);

      const rows = await forEvent(scope, 1);

      expect(byChannel(rows)).toEqual({
        Paid: { sessions: 2, conversions: 1 },
      });
      expect(rateByChannel(rows)).toEqual({ Paid: 50 });
    });

    it('totals the event conversions in the summary', async () => {
      const scope = createScope();
      const won = session('won');
      await ingestEvents(env, [
        hit(scope, '/', won, paid),
        happened(scope, won),
        hit(scope, '/', session('lost'), paid),
      ]);

      const [row] = await waitForRow(
        () =>
          pipeRows<ConversionRow>(env, 'conversion_summary', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_event: GOAL_EVENT,
          }),
        rows => Number(rows[0]?.sessions) === 2
      );

      expect(row).toMatchObject({
        sessions: 2,
        conversions: 1,
        conversion_rate_percent: 50,
      });
    });

    it('does not count an event another tenant sent', async () => {
      const scope = createScope();
      const rival = createRivalTenant(scope);
      const who = session('mine');
      await ingestEvents(env, [
        hit(scope, '/', who, paid),
        happened(rival, who),
      ]);

      const rows = await forEvent(scope, 1);

      expect(byChannel(rows)).toEqual({
        Paid: { sessions: 1, conversions: 0 },
      });
    });

    it('refuses a request that names both a goal page and a goal event', async () => {
      const scope = createScope();

      await expect(
        pipeRows<ConversionRow>(env, 'conversions', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_path: GOAL,
          goal_event: GOAL_EVENT,
        })
      ).rejects.toThrow(/goal_path/);
    });
  });

  describe('a goal that matches event names by structured conditions', () => {
    type Condition = {
      op: string;
      values: readonly string[];
      not?: boolean;
      ignore_case?: boolean;
    };
    const match = (...conditions: readonly Condition[]) =>
      JSON.stringify(
        conditions.map(({ op, values, not = false, ignore_case = false }) => ({
          op,
          values,
          not,
          ignore_case,
        }))
      );
    const happened = (scope: Scope, sessionId: string, action: string) =>
      createCustomEvent({ ...scope, action, sessionId });
    const converting = async (
      goal: string,
      actions: Record<string, string>,
      endpoint = 'conversions'
    ) => {
      const scope = createScope();
      const sessions = Object.fromEntries(
        Object.keys(actions).map(name => [name, session(name)])
      );
      await ingestEvents(env, [
        ...Object.keys(actions).map(name =>
          hit(scope, '/', sessions[name] ?? '', paid)
        ),
        ...Object.entries(actions).map(([name, action]) =>
          happened(scope, sessions[name] ?? '', action)
        ),
      ]);
      const rows = await waitForPipeRows<ConversionRow>(
        env,
        endpoint,
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event_match: goal,
        },
        1
      );
      return byChannel(rows).Paid;
    };

    it.each([
      [
        'equals',
        'signup_done',
        { hit: 'signup_done', longer: 'signup_done_2', other: 'x' },
        1,
      ],
      [
        'starts_with',
        'signup_',
        { hit: 'signup_a', also: 'signup_b', other: 'a_signup_' },
        2,
      ],
      [
        'ends_with',
        '_done',
        { hit: 'a_done', also: 'b_done', other: '_done_a' },
        2,
      ],
      ['contains', 'gnu', { hit: 'signup', also: 'gnu', other: 'sign' }, 2],
      [
        'glob',
        'sign?p_*',
        { hit: 'signup_x', also: 'signXp_', other: 'signup', two: 'signXYp_a' },
        2,
      ],
    ])('supports %s', async (op, value, actions, conversions) => {
      expect(await converting(match({ op, values: [value] }), actions)).toEqual(
        { sessions: Object.keys(actions).length, conversions }
      );
    });

    it("counts a session once when it matches any of a condition's values", async () => {
      expect(
        await converting(match({ op: 'equals', values: ['signup', 'trial'] }), {
          a: 'signup',
          b: 'trial',
          c: 'other',
        })
      ).toEqual({ sessions: 3, conversions: 2 });
    });

    it('lets ? stand for exactly one character and * for any run', async () => {
      expect(
        await converting(match({ op: 'glob', values: ['a?c'] }), {
          one: 'abc',
          none: 'ac',
          two: 'abbc',
        })
      ).toEqual({ sessions: 3, conversions: 1 });
      expect(
        await converting(match({ op: 'glob', values: ['a*c'] }), {
          none: 'ac',
          many: 'abbbc',
          other: 'abd',
        })
      ).toEqual({ sessions: 3, conversions: 2 });
    });

    it.each([
      ['an underscore', 'a_b*', { literal: 'a_bc', wildcard: 'aXbc' }],
      ['a backslash', 'a\\b*', { literal: 'a\\bc', wildcard: 'aXbc' }],
    ])(
      'treats %s in a glob value as a literal',
      async (_label, value, actions) => {
        expect(
          await converting(match({ op: 'glob', values: [value] }), actions)
        ).toEqual({ sessions: 2, conversions: 1 });
      }
    );

    it.each([
      ['equals', 'a_b', { literal: 'a_b', wildcard: 'aXb' }],
      ['contains', '_', { literal: 'a_b', wildcard: 'aXb' }],
      ['starts_with', 'a_', { literal: 'a_b', wildcard: 'aXb' }],
      ['ends_with', '_b', { literal: 'a_b', wildcard: 'aXb' }],
    ])('treats an underscore as literal in %s', async (op, value, actions) => {
      expect(await converting(match({ op, values: [value] }), actions)).toEqual(
        { sessions: 2, conversions: 1 }
      );
    });

    it('refuses a percent sign in a value, which Tinybird parameters cannot carry', async () => {
      const scope = createScope();

      await expect(
        pipeRows<ConversionRow>(env, 'conversions', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event_match: match({ op: 'glob', values: ['a%b*'] }),
        })
      ).rejects.toThrow(/goal_event_match/);
    });

    it('never counts a page view or a web vital as a matching event', async () => {
      const scope = createScope();
      const who = session('viewer');
      await ingestEvents(env, [hit(scope, '/', who, paid)]);

      const rows = await waitForPipeRows<ConversionRow>(
        env,
        'conversions',
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event_match: match({
            op: 'starts_with',
            values: ['internal_'],
            not: true,
          }),
        },
        1
      );

      expect(byChannel(rows)).toEqual({
        Paid: { sessions: 1, conversions: 0 },
      });
    });

    it('excludes events a negated condition matches', async () => {
      expect(
        await converting(
          match(
            { op: 'starts_with', values: ['signup_'] },
            { op: 'ends_with', values: ['_test'], not: true }
          ),
          { real: 'signup_done', other: 'signup_late', test: 'signup_test' }
        )
      ).toEqual({ sessions: 3, conversions: 2 });
    });

    it('negates a condition as a whole, so none of its values may match', async () => {
      expect(
        await converting(
          match(
            { op: 'starts_with', values: ['signup_'] },
            { op: 'ends_with', values: ['_test', '_demo'], not: true }
          ),
          { real: 'signup_done', test: 'signup_test', demo: 'signup_demo' }
        )
      ).toEqual({ sessions: 3, conversions: 1 });
    });

    it('converts on an event that merely fails a negated condition', async () => {
      expect(
        await converting(
          match({ op: 'starts_with', values: ['internal_'], not: true }),
          { customer: 'signup_done', staff: 'internal_signup' }
        )
      ).toEqual({ sessions: 2, conversions: 1 });
    });

    it('counts a session once however many of its events match', async () => {
      const scope = createScope();
      const who = session('busy');
      await ingestEvents(env, [
        hit(scope, '/', who, paid),
        happened(scope, who, 'signup_a'),
        happened(scope, who, 'signup_b'),
        happened(scope, who, 'signup_c'),
      ]);

      const rows = await waitForPipeRows<ConversionRow>(
        env,
        'conversions',
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event_match: match({ op: 'starts_with', values: ['signup_'] }),
        },
        1
      );

      expect(byChannel(rows)).toEqual({
        Paid: { sessions: 1, conversions: 1 },
      });
    });

    it('ignores case only when asked', async () => {
      const actions = { lower: 'signup', upper: 'SIGNUP', mixed: 'SignUp' };
      expect(
        await converting(match({ op: 'equals', values: ['SignUp'] }), actions)
      ).toEqual({ sessions: 3, conversions: 1 });
      expect(
        await converting(
          match({ op: 'equals', values: ['SignUp'], ignore_case: true }),
          actions
        )
      ).toEqual({ sessions: 3, conversions: 3 });
      expect(
        await converting(
          match({ op: 'glob', values: ['SIGN?P'], ignore_case: true }),
          actions
        )
      ).toEqual({ sessions: 3, conversions: 3 });
      expect(
        await converting(
          match({ op: 'contains', values: ['GNU'], ignore_case: true }),
          actions
        )
      ).toEqual({ sessions: 3, conversions: 3 });
    });

    it('needs one event to satisfy every condition', async () => {
      const scope = createScope();
      const both = session('both');
      const split = session('split');
      await ingestEvents(env, [
        hit(scope, '/', both, paid),
        happened(scope, both, 'signup_paid'),
        hit(scope, '/', split, paid),
        happened(scope, split, 'signup_free'),
        happened(scope, split, 'x_paid'),
      ]);

      const rows = await waitForPipeRows<ConversionRow>(
        env,
        'conversions',
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event_match: match(
            { op: 'starts_with', values: ['signup_'] },
            { op: 'ends_with', values: ['_paid'] }
          ),
        },
        1
      );

      expect(byChannel(rows)).toEqual({
        Paid: { sessions: 2, conversions: 1 },
      });
    });

    it('treats an injection attempt in a value as text that matches nothing', async () => {
      expect(
        await converting(match({ op: 'equals', values: ["x' OR '1'='1"] }), {
          visit: 'signup_done',
        })
      ).toEqual({ sessions: 1, conversions: 0 });
    });

    it('does not count an event another tenant sent', async () => {
      const scope = createScope();
      const rival = createRivalTenant(scope);
      const who = session('mine');
      await ingestEvents(env, [
        hit(scope, '/', who, paid),
        happened(rival, who, 'signup_done'),
      ]);

      const rows = await waitForPipeRows<ConversionRow>(
        env,
        'conversions',
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event_match: match({ op: 'equals', values: ['signup_done'] }),
        },
        1
      );

      expect(byChannel(rows)).toEqual({
        Paid: { sessions: 1, conversions: 0 },
      });
    });

    it('totals matcher conversions in the summary', async () => {
      const scope = createScope();
      const won = session('won');
      await ingestEvents(env, [
        hit(scope, '/', won, paid),
        happened(scope, won, 'signup_done'),
        hit(scope, '/', session('lost'), paid),
      ]);

      const [row] = await waitForRow(
        () =>
          pipeRows<ConversionRow>(env, 'conversion_summary', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_event_match: match({ op: 'starts_with', values: ['signup_'] }),
          }),
        rows => Number(rows[0]?.sessions) === 2
      );

      expect(row).toMatchObject({
        sessions: 2,
        conversions: 1,
        conversion_rate_percent: 50,
      });
    });

    const structure = /goal_event_match must be a list of 1 to 5 conditions/;
    const raw = (condition: Record<string, unknown>) =>
      JSON.stringify([
        {
          op: 'equals',
          values: ['a'],
          not: false,
          ignore_case: false,
          ...condition,
        },
      ]);
    const base: Readonly<Record<string, unknown>> = {
      op: 'equals',
      values: ['a'],
      not: false,
      ignore_case: false,
    };
    const without = (key: string) =>
      JSON.stringify([
        Object.fromEntries(
          Object.entries(base).filter(([name]) => name !== key)
        ),
      ]);

    it.each([
      ['malformed JSON', '{', structure],
      ['not a list', '{"op":"equals"}', structure],
      ['no conditions', '[]', structure],
      ['a condition that is not an object', '[1]', structure],
      [
        'six conditions',
        match(
          ...Array.from({ length: 6 }, () => ({ op: 'equals', values: ['a'] }))
        ),
        structure,
      ],
      ['an unknown operator', raw({ op: 'regex' }), structure],
      ['no values', raw({ values: [] }), structure],
      ['values that are not a list', raw({ values: 'a' }), structure],
      [
        'eleven values',
        raw({ values: Array.from({ length: 11 }, () => 'a') }),
        structure,
      ],
      ['an empty value', raw({ values: [''] }), structure],
      [
        'a value over 100 characters',
        raw({ values: ['a'.repeat(101)] }),
        structure,
      ],
      ['a number as a value', raw({ values: [1] }), structure],
      [
        'a null as the only value',
        raw({ values: [null], not: true }),
        structure,
      ],
      ['a null among the values', raw({ values: [null, 'a'] }), structure],
      ['a boolean as a value', raw({ values: [true] }), structure],
      ['an object as a value', raw({ values: [{}] }), structure],
      ['a missing not', without('not'), structure],
      ['a missing ignore_case', without('ignore_case'), structure],
      ['a not that is not a boolean', raw({ not: 'yes' }), structure],
      [
        'an ignore_case that is not a boolean',
        raw({ ignore_case: 1 }),
        structure,
      ],
      ['an unknown key', raw({ extra: true }), structure],
      [
        'a repeated key that hides a different value',
        '[{"op":"equals","values":[null],"not":true,"ignore_case":false,"values":["a"]}]',
        structure,
      ],
      [
        'a parameter over 1000 characters',
        ' '.repeat(1001) + match({ op: 'equals', values: ['a'] }),
        /at most 1000/,
      ],
    ])('refuses %s', async (_label, goal, message) => {
      const scope = createScope();

      for (const endpoint of ['conversions', 'conversion_summary']) {
        await expect(
          pipeRows<ConversionRow>(env, endpoint, {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_event_match: goal,
          })
        ).rejects.toThrow(message);
      }
    });

    it('does not turn a refused negation into a match on every event', async () => {
      const scope = createScope();
      const who = session('any');
      await ingestEvents(env, [
        hit(scope, '/', who, paid),
        happened(scope, who, 'anything'),
      ]);
      await waitForPipeRows<ConversionRow>(
        env,
        'conversions',
        {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event_match: match({ op: 'equals', values: ['nothing'] }),
        },
        1
      );

      await expect(
        pipeRows<ConversionRow>(env, 'conversions', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_event_match: raw({ values: [null], not: true }),
        })
      ).rejects.toThrow(structure);
    });

    it('accepts every limit exactly', async () => {
      const scope = createScope();
      const nine = Array.from({ length: 9 }, () => 'a'.repeat(100));
      const overhead =
        match({ op: 'equals', values: [...nine, 'x'] }).length - 1;
      const exactly1000 = match({
        op: 'equals',
        values: [...nine, 'x'.repeat(1000 - overhead)],
      });
      expect(exactly1000).toHaveLength(1000);

      for (const goal of [
        match(
          ...Array.from({ length: 5 }, () => ({ op: 'equals', values: ['a'] }))
        ),
        match({ op: 'equals', values: Array.from({ length: 10 }, () => 'a') }),
        match({ op: 'equals', values: ['a'.repeat(100)] }),
        exactly1000,
      ]) {
        await expect(
          pipeRows<ConversionRow>(env, 'conversions', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_event_match: goal,
          })
        ).resolves.toBeDefined();
      }
    });

    it('uses the same limits as the dashboard validator', () => {
      expect([
        GOAL_EVENT_MATCH_MAX_CONDITIONS,
        GOAL_EVENT_MATCH_MAX_VALUES,
        GOAL_EVENT_MATCH_MAX_VALUE_LENGTH,
        GOAL_EVENT_MATCH_MAX_LENGTH,
      ]).toEqual([
        MAX_CONDITIONS,
        MAX_VALUES,
        MAX_VALUE_LENGTH,
        MAX_MATCH_PARAM_LENGTH,
      ]);
    });

    it('refuses a goal that also names a page or an event', async () => {
      const scope = createScope();
      const otherGoals: readonly Readonly<Record<string, string>>[] = [
        { goal_path: GOAL },
        { goal_event: GOAL_EVENT_NAME },
      ];

      for (const other of otherGoals) {
        await expect(
          pipeRows<ConversionRow>(env, 'conversions', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_event_match: match({ op: 'equals', values: ['a'] }),
            ...other,
          })
        ).rejects.toThrow(/goal_event_match/);
      }
    });
    it.each([['conversions'], ['conversion_summary']])(
      'no longer takes a regex pattern: %s refuses a goal that only has one',
      async endpoint => {
        const scope = createScope();

        await expect(
          pipeRows<ConversionRow>(env, endpoint, {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_event_pattern: 'signup_.*',
          })
        ).rejects.toThrow(
          /Give exactly one of goal_path, goal_event or goal_event_match/
        );
      }
    );

    it.each([
      ['a page and an event', { goal_path: GOAL, goal_event: GOAL_EVENT_NAME }],
      ['none of them', {}],
    ])(
      'names the goal parameters when it is given %s',
      async (_label, goal) => {
        const scope = createScope();

        for (const endpoint of ['conversions', 'conversion_summary']) {
          await expect(
            pipeRows<ConversionRow>(env, endpoint, {
              tenant_id: scope.tenantId,
              domain: scope.domain,
              ...goal,
            })
          ).rejects.toThrow(
            /Give exactly one of goal_path, goal_event or goal_event_match/
          );
        }
      }
    );
  });
});
