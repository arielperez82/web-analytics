import { describe, expect, inject, it } from 'vitest';

import {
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
  value: number | string;
  bar_percent: number | string;
  sessions: number | string;
  known: number | string;
  anonymous: number | string;
  pageviews: number | string;
};

describe.concurrent('daily series', () => {
  const env = inject('tinybird');

  const series = (
    scope: Scope,
    expectedTotal: number,
    params: Readonly<Record<string, number | string>> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<Row>(env, 'daily_series', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          date_from: dayOf(3),
          date_to: dayOf(0),
          ...params,
        }),
      rows =>
        rows.reduce((sum, row) => sum + Number(row.value), 0) === expectedTotal
    );
  const values = (rows: readonly Row[]) => rows.map(row => Number(row.value));
  const bars = (rows: readonly Row[]) =>
    rows.map(row => Number(row.bar_percent));

  const hit = (
    scope: Scope,
    visitorId: string,
    days: number,
    options: {
      idMode?: string;
      userAgent?: string;
      location?: string;
      sessionId?: string;
    } = {}
  ) =>
    createPageHitEvent({
      ...scope,
      pathname: '/a',
      visitorId,
      idMode: options.idMode ?? 'persistent',
      now: daysAgo(days),
      ...(options.userAgent === undefined
        ? {}
        : { userAgent: options.userAgent }),
      ...(options.location === undefined ? {} : { location: options.location }),
      ...(options.sessionId === undefined
        ? {}
        : { sessionId: options.sessionId }),
    });

  it('lists every day of the range oldest first, with zero for quiet days', async () => {
    const scope = createScope();
    await ingestEvents(env, [hit(scope, 'v-1', 1)]);

    const rows = await series(scope, 1);

    expect(rows.map(row => row.date)).toEqual([
      dayOf(3),
      dayOf(2),
      dayOf(1),
      dayOf(0),
    ]);
    expect(values(rows)).toEqual([0, 0, 1, 0]);
  });

  it('counts sessions per day by default', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, 'v-1', 2),
      hit(scope, 'v-2', 2),
      hit(scope, 'v-1', 0),
    ]);

    expect(values(await series(scope, 3))).toEqual([0, 2, 0, 1]);
  });

  it('shows a known visitor on each day they came', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, 'v-1', 2),
      hit(scope, 'v-1', 1),
      hit(scope, 'v-1', 0),
    ]);

    const rows = await series(scope, 3, { metric: 'known' });

    expect(values(rows)).toEqual([0, 1, 1, 1]);
  });

  it('counts anonymous visitors and page views per day', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, 'd-1', 2, { idMode: 'daily_direct' }),
      hit(scope, 'd-2', 2, { idMode: 'daily_direct' }),
      hit(scope, 'd-1', 2, { idMode: 'daily_direct' }),
    ]);

    const daily = await series(scope, 2, { metric: 'anonymous' });
    const views = await series(scope, 3, { metric: 'pageviews' });

    expect(values(daily)).toEqual([0, 2, 0, 0]);
    expect(values(views)).toEqual([0, 3, 0, 0]);
  });

  it('carries every metric on each day, so one call serves all of them', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, 'v-1', 2),
      hit(scope, 'v-1', 2),
      hit(scope, 'v-2', 2),
      hit(scope, 'd-1', 2, { idMode: 'daily_direct' }),
    ]);

    expect(values(await series(scope, 4, { metric: 'pageviews' }))).toEqual([
      0, 4, 0, 0,
    ]);
    const rows = await pipeRows<Row>(env, 'daily_series', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      date_from: dayOf(3),
      date_to: dayOf(0),
    });

    expect(
      rows.map(row => [
        Number(row.sessions),
        Number(row.known),
        Number(row.anonymous),
        Number(row.pageviews),
      ])
    ).toEqual([
      [0, 0, 0, 0],
      [4, 2, 1, 4],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
  });

  it('sizes each bar against the busiest day, as a percentage', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, 'v-1', 2),
      hit(scope, 'v-2', 2),
      hit(scope, 'v-3', 2),
      hit(scope, 'v-4', 2),
      hit(scope, 'v-5', 0),
      hit(scope, 'v-6', 0),
    ]);

    const rows = await series(scope, 6);

    expect(bars(rows)).toEqual([0, 100, 0, 50]);
  });

  it('gives zero bars when nothing happened', async () => {
    const scope = createScope();

    const rows = await series(scope, 0);

    expect(bars(rows)).toEqual([0, 0, 0, 0]);
  });

  it('leaves bots out unless asked to include them', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, 'v-1', 1),
      hit(scope, 'v-bot', 1, { userAgent: CRAWLER }),
    ]);

    expect(values(await series(scope, 1))).toEqual([0, 0, 1, 0]);
    expect(values(await series(scope, 2, { include_bots: 1 }))).toEqual([
      0, 0, 2, 0,
    ]);
  });

  it('responds to the cross filters', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hit(scope, 'v-es', 1, { location: 'ES' }),
      hit(scope, 'v-us', 1, { location: 'US' }),
      hit(scope, 'v-us-2', 1, { location: 'US' }),
    ]);

    const rows = await series(scope, 1, { location: 'ES' });

    expect(values(rows)).toEqual([0, 0, 1, 0]);
  });

  describe('compared with another period', () => {
    type Paired = Row & {
      previous_date: string | null;
      previous_value: number | string | null;
      previous_sessions: number | string | null;
      previous_known: number | string | null;
      previous_anonymous: number | string | null;
      previous_pageviews: number | string | null;
    };

    const hitOn = (
      scope: Scope,
      visitorId: string,
      day: string,
      sessionId: string = crypto.randomUUID()
    ) =>
      createPageHitEvent({
        ...scope,
        pathname: '/a',
        visitorId,
        sessionId,
        idMode: 'persistent',
        now: new Date(`${day}T12:00:00Z`),
      });

    const paired = (scope: Scope, params: Readonly<Record<string, string>>) =>
      waitForRow(
        () =>
          pipeRows<Paired>(env, 'daily_series', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            metric: 'pageviews',
            ...params,
          }),
        rows => rows.some(row => Number(row.value) > 0)
      );

    const pairs = (rows: readonly Paired[]) =>
      rows.map(row => [
        row.date,
        Number(row.value),
        row.previous_date,
        row.previous_value === null ? null : Number(row.previous_value),
      ]);

    it('pairs each day with the day at the same place in the compared period', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, 'v-1', '2026-11-16'),
        hitOn(scope, 'v-2', '2026-11-16'),
        hitOn(scope, 'v-3', '2026-11-09'),
      ]);

      const rows = await paired(scope, {
        date_from: '2026-11-16',
        date_to: '2026-11-17',
        compare: 'previous_week',
      });

      expect(pairs(rows)).toEqual([
        ['2026-11-16', 2, '2026-11-09', 1],
        ['2026-11-17', 0, '2026-11-10', 0],
      ]);
    });

    it('starts a compared period that would begin on a day the zone skipped on the day after but ends it where it would have ended, so each day pairs a day later and the last compared day reads nothing', async () => {
      const scope = createScope();
      const hitAt = (at: string) =>
        createPageHitEvent({
          ...scope,
          pathname: '/a',
          visitorId: 'v-1',
          idMode: 'persistent',
          now: new Date(at),
        });
      await ingestEvents(env, [
        hitAt('2012-01-29T22:00:00Z'),
        hitAt('2011-12-30T22:00:00Z'),
        hitAt('2011-12-30T22:10:00Z'),
        hitAt('2011-12-31T22:00:00Z'),
        hitAt('2011-12-31T22:10:00Z'),
        hitAt('2011-12-31T22:20:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Pacific/Apia',
        date_from: '2012-01-30',
        date_to: '2012-01-31',
        compare: 'previous_month',
      });

      expect(pairs(rows)).toEqual([
        ['2012-01-30', 1, '2011-12-31', 2],
        ['2012-01-31', 0, '2012-01-01', 0],
      ]);
    });

    it('carries every metric of the compared day', async () => {
      const scope = createScope();
      const twoPages = crypto.randomUUID();
      await ingestEvents(env, [
        hitOn(scope, 'v-1', '2026-11-15', twoPages),
        hitOn(scope, 'v-1', '2026-11-15', twoPages),
        hitOn(scope, 'v-2', '2026-11-15'),
        createPageHitEvent({
          ...scope,
          pathname: '/a',
          visitorId: 'd-1',
          idMode: 'daily_direct',
          now: new Date('2026-11-15T12:00:00Z'),
        }),
        hitOn(scope, 'v-9', '2026-11-16'),
      ]);

      const [row] = await paired(scope, {
        date_from: '2026-11-16',
        date_to: '2026-11-16',
        compare: 'previous_period',
      });

      expect(
        [
          row?.previous_sessions,
          row?.previous_known,
          row?.previous_anonymous,
          row?.previous_pageviews,
        ].map(Number)
      ).toEqual([3, 2, 1, 4]);
    });

    it('leaves the compared columns empty when nothing is compared', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, 'v-1', '2026-11-16')]);

      const [row] = await paired(scope, {
        date_from: '2026-11-16',
        date_to: '2026-11-16',
      });

      expect([row?.previous_date, row?.previous_value]).toEqual([null, null]);
    });

    it('counts a day in both periods when the compared period overlaps the range', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, 'v-1', '2026-11-02')]);

      const rows = await paired(scope, {
        date_from: '2026-11-01',
        date_to: '2026-11-10',
        compare: 'previous_week',
      });

      expect(
        pairs(rows).filter(
          ([date, value, previousDate, previous]) =>
            [date, previousDate].includes('2026-11-02') &&
            (value !== 0 || previous !== 0)
        )
      ).toEqual([
        ['2026-11-02', 1, '2026-10-26', 0],
        ['2026-11-09', 0, '2026-11-02', 1],
      ]);
    });

    it('compares all time from the first day with data', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, 'v-1', '2026-11-09')]);

      const rows = await paired(scope, {
        date_from: '1970-01-01',
        date_to: '2026-11-10',
        compare: 'previous_period',
      });

      expect(pairs(rows)).toEqual([
        ['2026-11-09', 1, '2026-11-07', 0],
        ['2026-11-10', 0, '2026-11-08', 0],
      ]);
    });

    it('refuses an exact window, which a day series cannot read', async () => {
      const scope = createScope();

      await expect(
        pipeRows(env, 'daily_series', {
          tenant_id: scope.tenantId,
          from_at: '2026-11-16T00:00:00Z',
          to_at: '2026-11-17T00:00:00Z',
        })
      ).rejects.toThrow(/A daily series is read in whole days/);
    });
  });

  it('never shows the numbers of another tenant, even on the same domain', async () => {
    const mine = createScope();
    const rival = createRivalTenant(mine);
    await ingestEvents(env, [
      hit(mine, 'v-1', 1),
      hit(rival, 'v-2', 1),
      hit(rival, 'v-3', 1),
    ]);

    expect(values(await series(mine, 1))).toEqual([0, 0, 1, 0]);
  });
});
