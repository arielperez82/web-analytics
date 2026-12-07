import { describe, expect, inject, it } from 'vitest';

import {
  createCustomEvent,
  createPageHitEvent,
  createRivalTenant,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

const DAY_MS = 24 * 60 * 60 * 1000;
const CRAWLER = 'Mozilla/5.0 (Linux; Android 10) Googlebot/2.1';
const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY_MS);
const dayOf = (days: number): string =>
  new Date(daysAgo(days).getTime() - 60_000).toISOString().slice(0, 10);

type Row = {
  date: string;
  session_count: number | string;
  bounce_rate_percent: number | string | null;
  avg_session_sec: number | string | null;
};

describe.concurrent('daily engagement series', () => {
  const env = inject('tinybird');

  const read = (
    scope: Scope,
    params: Readonly<Record<string, number | string>> = {}
  ) =>
    pipeRows<Row>(env, 'daily_engagement_series', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      date_from: dayOf(3),
      date_to: dayOf(0),
      ...params,
    });

  const series = (
    scope: Scope,
    expectedSessions: number,
    params: Readonly<Record<string, number | string>> = {}
  ) =>
    waitForRow(
      () => read(scope, params),
      rows =>
        rows.reduce((sum, row) => sum + Number(row.session_count), 0) ===
        expectedSessions
    );

  const bounce = (rows: readonly Row[]) =>
    rows.map(row =>
      row.bounce_rate_percent === null ? null : Number(row.bounce_rate_percent)
    );
  const average = (rows: readonly Row[]) =>
    rows.map(row =>
      row.avg_session_sec === null ? null : Number(row.avg_session_sec)
    );

  const visit = (
    scope: Scope,
    pages: readonly number[],
    days: number,
    userAgent?: string
  ) => {
    const sessionId = crypto.randomUUID();
    return pages.map(offsetSeconds =>
      createPageHitEvent({
        ...scope,
        pathname: `/page-${String(offsetSeconds)}`,
        sessionId,
        offsetSeconds,
        now: daysAgo(days),
        ...(userAgent === undefined ? {} : { userAgent }),
      })
    );
  };

  it('gives each day its own bounce rate and average session length, and nothing for quiet days', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...visit(scope, [0], 2),
      ...visit(scope, [0, 30], 2),
      ...visit(scope, [0, 60, 120], 1),
    ]);

    const rows = await series(scope, 3);

    expect(rows.map(row => row.date)).toEqual([
      dayOf(3),
      dayOf(2),
      dayOf(1),
      dayOf(0),
    ]);
    expect(bounce(rows)).toEqual([null, 50, 0, null]);
    expect(average(rows)).toEqual([null, 15, 120, null]);
  });

  it('agrees with the engagement figures for the same range when weighted by sessions', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...visit(scope, [0], 2),
      ...visit(scope, [0, 30], 2),
      ...visit(scope, [0, 60, 120], 1),
    ]);

    const rows = await series(scope, 3);
    const card = await waitForRow(
      () =>
        pipeRows<Record<string, number | string>>(env, 'engagement', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          date_from: dayOf(3),
          date_to: dayOf(0),
        }),
      found => Number(found[0]?.pageviews) === 6
    );

    const sessions = rows.reduce(
      (sum, row) => sum + Number(row.session_count),
      0
    );
    const weighted = (pick: (row: Row) => number) =>
      rows.reduce(
        (sum, row) => sum + pick(row) * Number(row.session_count),
        0
      ) / sessions;
    expect(weighted(row => Number(row.bounce_rate_percent))).toBeCloseTo(
      Number(card[0]?.bounce_rate_percent),
      1
    );
    expect(weighted(row => Number(row.avg_session_sec))).toBeCloseTo(
      Number(card[0]?.avg_session_sec),
      1
    );
  });

  it('does not count a one-page visit as a bounce when the visitor clicked something', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/',
        sessionId,
        now: daysAgo(2),
      }),
      createCustomEvent({
        ...scope,
        action: 'link_click',
        sessionId,
        now: daysAgo(2),
      }),
      ...visit(scope, [0], 2),
    ]);

    const rows = await series(scope, 2);

    expect(bounce(rows)).toEqual([null, 50, null, null]);
  });

  it('counts a session on the day of its first page view, once, even when it runs past midnight', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const justBeforeMidnight = new Date('2026-11-16T23:59:30Z');
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/a',
        sessionId,
        now: justBeforeMidnight,
      }),
      createPageHitEvent({
        ...scope,
        pathname: '/b',
        sessionId,
        now: justBeforeMidnight,
        offsetSeconds: 60,
      }),
    ]);

    const rows = await waitForRow(
      () => read(scope, { date_from: '2026-11-16', date_to: '2026-11-17' }),
      found => found.some(row => Number(row.session_count) > 0)
    );

    expect(rows.map(row => [row.date, Number(row.session_count)])).toEqual([
      ['2026-11-16', 1],
      ['2026-11-17', 0],
    ]);
    expect(average(rows)).toEqual([60, null]);
  });

  it('measures a session that began on the last day of the range by all of it, even the part after the range', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const justBeforeMidnight = new Date('2026-11-16T23:59:30Z');
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/a',
        sessionId,
        now: justBeforeMidnight,
      }),
      createPageHitEvent({
        ...scope,
        pathname: '/b',
        sessionId,
        now: justBeforeMidnight,
        offsetSeconds: 120,
      }),
    ]);

    const rows = await waitForRow(
      () => read(scope, { date_from: '2026-11-16', date_to: '2026-11-16' }),
      found => found.some(row => Number(row.session_count) > 0)
    );

    expect(bounce(rows)).toEqual([0]);
    expect(average(rows)).toEqual([120]);
  });

  it('leaves out a session that began before the range, instead of counting its tail', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const justBeforeMidnight = new Date('2026-11-16T23:59:30Z');
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/a',
        sessionId,
        now: justBeforeMidnight,
      }),
      createPageHitEvent({
        ...scope,
        pathname: '/b',
        sessionId,
        now: justBeforeMidnight,
        offsetSeconds: 60,
      }),
      createPageHitEvent({
        ...scope,
        pathname: '/other',
        sessionId: crypto.randomUUID(),
        now: new Date('2026-11-17T10:00:00Z'),
      }),
    ]);

    const rows = await waitForRow(
      () => read(scope, { date_from: '2026-11-17', date_to: '2026-11-17' }),
      found => found.some(row => Number(row.session_count) > 0)
    );

    expect(rows.map(row => Number(row.session_count))).toEqual([1]);
  });

  it('leaves out crawler traffic unless asked for it', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...visit(scope, [0, 30], 2),
      ...visit(scope, [0], 2, CRAWLER),
    ]);

    const without = await series(scope, 1);
    const withBots = await series(scope, 2, { include_bots: 1 });

    expect(bounce(without)).toEqual([null, 0, null, null]);
    expect(bounce(withBots)).toEqual([null, 50, null, null]);
  });

  describe('compared with another period', () => {
    type Paired = Row & {
      previous_date: string | null;
      previous_session_count: number | string | null;
      previous_bounce_rate_percent: number | string | null;
      previous_avg_session_sec: number | string | null;
    };

    const visitAt = (scope: Scope, pages: readonly number[], at: string) => {
      const sessionId = crypto.randomUUID();
      return pages.map(offsetSeconds =>
        createPageHitEvent({
          ...scope,
          pathname: `/page-${String(offsetSeconds)}`,
          sessionId,
          offsetSeconds,
          now: new Date(at),
        })
      );
    };

    const orNull = (value: number | string | null) =>
      value === null ? null : Number(value);

    const paired = (
      scope: Scope,
      params: Readonly<Record<string, string>>,
      ready: (rows: readonly Paired[]) => boolean
    ) =>
      waitForRow(
        () =>
          pipeRows<Paired>(env, 'daily_engagement_series', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            ...params,
          }),
        ready
      );

    const pairs = (rows: readonly Paired[]) =>
      rows.map(row => [
        row.date,
        Number(row.session_count),
        orNull(row.bounce_rate_percent),
        orNull(row.avg_session_sec),
        row.previous_date,
        orNull(row.previous_session_count),
        orNull(row.previous_bounce_rate_percent),
        orNull(row.previous_avg_session_sec),
      ]);

    it('pairs each day with the day at the same place in the compared period', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...visitAt(scope, [0, 30], '2026-11-16T12:00:00Z'),
        ...visitAt(scope, [0], '2026-11-09T12:00:00Z'),
      ]);

      const rows = await paired(
        scope,
        {
          date_from: '2026-11-16',
          date_to: '2026-11-17',
          compare: 'previous_week',
        },
        data => data.some(row => Number(row.previous_session_count) > 0)
      );

      expect(pairs(rows)).toEqual([
        ['2026-11-16', 1, 0, 30, '2026-11-09', 1, 100, 0],
        ['2026-11-17', 0, null, null, '2026-11-10', 0, null, null],
      ]);
    });

    it('leaves the compared columns empty when nothing is compared', async () => {
      const scope = createScope();
      await ingestEvents(env, visitAt(scope, [0], '2026-11-16T12:00:00Z'));

      const rows = await paired(
        scope,
        { date_from: '2026-11-16', date_to: '2026-11-16' },
        data => data.some(row => Number(row.session_count) > 0)
      );

      expect(pairs(rows)).toEqual([
        ['2026-11-16', 1, 100, 0, null, null, null, null],
      ]);
    });

    it('counts a session in both periods when the compared period overlaps the range', async () => {
      const scope = createScope();
      await ingestEvents(env, visitAt(scope, [0, 20], '2026-11-02T12:00:00Z'));

      const rows = await paired(
        scope,
        {
          date_from: '2026-11-01',
          date_to: '2026-11-10',
          compare: 'previous_week',
        },
        data => data.some(row => Number(row.previous_session_count) > 0)
      );

      expect(
        pairs(rows).filter(
          ([, sessions, , , , previous]) => sessions !== 0 || previous !== 0
        )
      ).toEqual([
        ['2026-11-02', 1, 0, 20, '2026-10-26', 0, null, null],
        ['2026-11-09', 0, null, null, '2026-11-02', 1, 0, 20],
      ]);
    });

    it('reads the compared period as the range is read: no tail of an earlier session, all of a late one', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...visitAt(scope, [0, 120], '2026-11-15T00:00:00Z'),
        ...visitAt(scope, [0, 120], '2026-11-16T00:00:00Z'),
      ]);

      const rows = await paired(
        scope,
        {
          date_from: '2026-11-16',
          date_to: '2026-11-16',
          compare: 'previous_period',
        },
        data => data.some(row => Number(row.previous_session_count) > 0)
      );

      expect(pairs(rows)).toEqual([
        ['2026-11-16', 0, null, null, '2026-11-15', 1, 0, 120],
      ]);
    });

    it('decides whether a session bounced within its own period, so comparing cannot change it', async () => {
      const scope = createScope();
      const sessionId = crypto.randomUUID();
      const engagedBefore = crypto.randomUUID();
      await ingestEvents(env, [
        createPageHitEvent({
          ...scope,
          pathname: '/',
          sessionId,
          now: new Date('2026-11-16T12:00:00Z'),
        }),
        createCustomEvent({
          ...scope,
          action: 'link_click',
          sessionId,
          now: new Date('2026-11-08T12:00:00Z'),
        }),
        createPageHitEvent({
          ...scope,
          pathname: '/',
          sessionId: engagedBefore,
          now: new Date('2026-11-09T12:00:00Z'),
        }),
        createCustomEvent({
          ...scope,
          action: 'link_click',
          sessionId: engagedBefore,
          now: new Date('2026-11-09T12:05:00Z'),
        }),
      ]);
      const day = { date_from: '2026-11-16', date_to: '2026-11-16' };
      const seen = (data: readonly Paired[]) =>
        data.some(row => Number(row.session_count) > 0);

      const alone = await paired(scope, day, seen);
      const compared = await paired(
        scope,
        { ...day, compare: 'previous_week' },
        data =>
          seen(data) && data.some(row => Number(row.previous_session_count) > 0)
      );

      expect(bounce(alone)).toEqual([100]);
      expect(bounce(compared)).toEqual([100]);
      expect(
        compared.map(row => Number(row.previous_bounce_rate_percent))
      ).toEqual([0]);
    });

    it('refuses an exact window, which a day series cannot read', async () => {
      const scope = createScope();

      await expect(
        pipeRows(env, 'daily_engagement_series', {
          tenant_id: scope.tenantId,
          from_at: '2026-11-16T00:00:00Z',
          to_at: '2026-11-17T00:00:00Z',
        })
      ).rejects.toThrow(/A daily series is read in whole days/);
    });
  });

  it('keeps tenants apart', async () => {
    const scope = createScope();
    const rival = createRivalTenant(scope);
    await ingestEvents(env, [
      ...visit(scope, [0, 30], 2),
      ...visit(rival, [0], 2),
    ]);

    const rows = await series(scope, 1);

    expect(bounce(rows)).toEqual([null, 0, null, null]);
  });
});
