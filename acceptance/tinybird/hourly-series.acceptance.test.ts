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

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CRAWLER = 'Mozilla/5.0 (Linux; Android 10) Googlebot/2.1';

const midnight = (daysAgo: number): Date => {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
      daysAgo * DAY_MS
  );
};
const dayOf = (daysAgo: number): string =>
  midnight(daysAgo).toISOString().slice(0, 10);
const utcWindow = (fromDaysAgo: number, toDaysAgo: number) => ({
  from_at: `${dayOf(fromDaysAgo)}T00:00:00Z`,
  to_at: `${dayOf(toDaysAgo - 1)}T00:00:00Z`,
});

type Row = {
  hour: string;
  value: number | string;
  bar_percent: number | string;
  sessions: number | string;
  known: number | string;
  anonymous: number | string;
  pageviews: number | string;
};

type HitOptions = {
  readonly idMode?: string;
  readonly userAgent?: string;
  readonly location?: string;
  readonly sessionId?: string;
};

describe.concurrent('hourly series', () => {
  const env = inject('tinybird');

  const hitOn = (scope: Scope, at: string) =>
    createPageHitEvent({
      ...scope,
      pathname: '/a',
      visitorId: 'v-1',
      idMode: 'persistent',
      now: new Date(Date.parse(at) + 60_000),
    });

  const hitAt = (
    scope: Scope,
    visitorId: string,
    daysAgo: number,
    hour: number,
    options: HitOptions = {}
  ) =>
    createPageHitEvent({
      ...scope,
      pathname: '/a',
      visitorId,
      idMode: options.idMode ?? 'persistent',
      now: new Date(midnight(daysAgo).getTime() + hour * HOUR_MS + 5 * 60_000),
      ...(options.userAgent === undefined
        ? {}
        : { userAgent: options.userAgent }),
      ...(options.location === undefined ? {} : { location: options.location }),
      ...(options.sessionId === undefined
        ? {}
        : { sessionId: options.sessionId }),
    });

  const series = (
    scope: Scope,
    expectedTotal: number,
    params: Readonly<Record<string, number | string>> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<Row>(env, 'hourly_series', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...utcWindow(3, 3),
          ...params,
        }),
      rows =>
        rows.reduce((sum, row) => sum + Number(row.value), 0) === expectedTotal
    );
  const values = (rows: readonly Row[]) => rows.map(row => Number(row.value));
  const at = (hour: number, ...others: readonly number[]) =>
    Array.from({ length: 24 }, (_, index) =>
      [hour, ...others].includes(index) ? 1 : 0
    );

  it('lists every UTC hour of the day oldest first, with zero for quiet hours', async () => {
    const scope = createScope();
    await ingestEvents(env, [hitAt(scope, 'v-1', 3, 9)]);

    const rows = await series(scope, 1);

    expect(rows).toHaveLength(24);
    expect(rows[0]?.hour).toBe(`${dayOf(3)} 00:00:00`);
    expect(rows[23]?.hour).toBe(`${dayOf(3)} 23:00:00`);
    expect(values(rows)).toEqual(at(9));
  });

  it('carries every metric on each hour, so one call serves all of them', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hitAt(scope, 'v-1', 3, 9),
      hitAt(scope, 'v-1', 3, 9),
      hitAt(scope, 'v-2', 3, 9),
      hitAt(scope, 'd-1', 3, 9, { idMode: 'daily_direct' }),
    ]);

    expect(values(await series(scope, 4, { metric: 'pageviews' }))[9]).toBe(4);
    const rows = await pipeRows<Row>(env, 'hourly_series', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...utcWindow(3, 3),
    });

    expect(rows).toHaveLength(24);
    expect(
      [rows[8], rows[9], rows[10]].map(row => [
        Number(row?.sessions),
        Number(row?.known),
        Number(row?.anonymous),
        Number(row?.pageviews),
      ])
    ).toEqual([
      [0, 0, 0, 0],
      [4, 2, 1, 4],
      [0, 0, 0, 0],
    ]);
  });

  it('counts sessions per hour by default', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hitAt(scope, 'v-1', 3, 9),
      hitAt(scope, 'v-2', 3, 9),
      hitAt(scope, 'v-1', 3, 14),
    ]);

    const rows = await series(scope, 3);

    expect(values(rows)[9]).toBe(2);
    expect(values(rows)[14]).toBe(1);
  });

  it('shows a known visitor in each hour they came, not once for the day', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hitAt(scope, 'v-1', 3, 9),
      hitAt(scope, 'v-1', 3, 10),
    ]);

    const rows = await series(scope, 2, { metric: 'known' });

    expect(values(rows)).toEqual(at(9, 10));
  });

  it('counts anonymous visitors and page views per hour', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hitAt(scope, 'd-1', 3, 9, { idMode: 'daily_direct' }),
      hitAt(scope, 'd-2', 3, 9, { idMode: 'daily_direct' }),
      hitAt(scope, 'd-1', 3, 9, { idMode: 'daily_direct' }),
    ]);

    const daily = await series(scope, 2, { metric: 'anonymous' });
    const views = await series(scope, 3, { metric: 'pageviews' });

    expect(values(daily)[9]).toBe(2);
    expect(values(views)[9]).toBe(3);
  });

  it('sizes each bar against the busiest hour, as a percentage', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hitAt(scope, 'v-1', 3, 9),
      hitAt(scope, 'v-2', 3, 9),
      hitAt(scope, 'v-3', 3, 9),
      hitAt(scope, 'v-4', 3, 9),
      hitAt(scope, 'v-5', 3, 14),
    ]);

    const rows = await series(scope, 5);

    expect(rows.map(row => Number(row.bar_percent))[9]).toBe(100);
    expect(rows.map(row => Number(row.bar_percent))[14]).toBe(25);
    expect(rows.map(row => Number(row.bar_percent))[0]).toBe(0);
  });

  it('spans several days, one row per hour', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hitAt(scope, 'v-1', 4, 23),
      hitAt(scope, 'v-2', 3, 0),
    ]);

    const rows = await series(scope, 2, utcWindow(4, 3));

    expect(rows).toHaveLength(48);
    expect(values(rows)[23]).toBe(1);
    expect(values(rows)[24]).toBe(1);
  });

  it('reads an ISO 8601 instant with an offset, so a local day reads as its own 24 hours', async () => {
    const scope = createScope();
    await ingestEvents(env, [hitAt(scope, 'v-1', 3, 9)]);

    const rows = await series(scope, 1, {
      from_at: `${dayOf(3)}T00:00:00-05:00`,
      to_at: `${dayOf(2)}T00:00:00-05:00`,
    });

    expect(rows).toHaveLength(24);
    expect(rows[0]?.hour).toBe(`${dayOf(3)} 05:00:00`);
    expect(values(rows)[4]).toBe(1);
  });

  it('refuses a window of more than 744 hours', async () => {
    const scope = createScope();

    await expect(
      pipeRows<Row>(env, 'hourly_series', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        from_at: '2026-10-01T00:00:00Z',
        to_at: '2026-11-01T01:00:00Z',
      })
    ).rejects.toThrow(/744/);
  });

  it('accepts a window of exactly 744 hours', async () => {
    const scope = createScope();

    const rows = await pipeRows<Row>(env, 'hourly_series', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      from_at: '2026-10-01T00:00:00Z',
      to_at: '2026-11-01T00:00:00Z',
    });

    expect(rows).toHaveLength(744);
  });

  describe('with bucket_hours', () => {
    it('groups the hours into buckets and counts each session once per bucket', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitAt(scope, 'v-1', 3, 1, { sessionId: 'shared' }),
        hitAt(scope, 'v-1', 3, 3, { sessionId: 'shared' }),
        hitAt(scope, 'v-2', 3, 5),
        hitAt(scope, 'v-3', 3, 9),
      ]);

      const rows = await series(scope, 3, { bucket_hours: 4 });

      expect(values(rows)).toEqual([1, 1, 1, 0, 0, 0]);
      expect(rows[1]?.hour).toBe(`${dayOf(3)} 04:00:00`);
    });

    it('starts the buckets at from_at, not at midnight', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitAt(scope, 'v-1', 3, 6)]);

      const rows = await series(scope, 1, {
        bucket_hours: 4,
        from_at: `${dayOf(3)}T05:00:00Z`,
        to_at: `${dayOf(2)}T05:00:00Z`,
      });

      expect(rows.map(row => row.hour)).toEqual([
        `${dayOf(3)} 05:00:00`,
        `${dayOf(3)} 09:00:00`,
        `${dayOf(3)} 13:00:00`,
        `${dayOf(3)} 17:00:00`,
        `${dayOf(3)} 21:00:00`,
        `${dayOf(2)} 01:00:00`,
      ]);
      expect(values(rows)).toEqual([1, 0, 0, 0, 0, 0]);
    });

    it('buckets a local day from its own midnight when the window has an offset', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitAt(scope, 'v-1', 3, 6),
        hitAt(scope, 'v-2', 3, 10),
        hitAt(scope, 'v-3', 3, 11),
      ]);

      const rows = await series(scope, 3, {
        bucket_hours: 4,
        from_at: `${dayOf(3)}T00:00:00-05:00`,
        to_at: `${dayOf(2)}T00:00:00-05:00`,
      });

      expect(rows).toHaveLength(6);
      expect(rows[0]?.hour).toBe(`${dayOf(3)} 05:00:00`);
      expect(values(rows)).toEqual([1, 2, 0, 0, 0, 0]);
    });

    it('applies the filters to each bucket', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitAt(scope, 'v-1', 3, 1, { location: 'ES' }),
        hitAt(scope, 'v-2', 3, 2, { location: 'FR' }),
        hitAt(scope, 'v-3', 3, 5, { location: 'ES' }),
      ]);

      const rows = await series(scope, 2, {
        bucket_hours: 4,
        location: 'ES',
      });

      expect(values(rows)).toEqual([1, 1, 0, 0, 0, 0]);
    });

    it('ends with a shorter bucket when the window is not a multiple of the bucket', async () => {
      const scope = createScope();

      const rows = await pipeRows<Row>(env, 'hourly_series', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        bucket_hours: 4,
        from_at: `${dayOf(3)}T00:00:00Z`,
        to_at: `${dayOf(3)}T06:00:00Z`,
      });

      expect(rows).toHaveLength(2);
    });

    it('fits a month into 186 buckets of four hours', async () => {
      const scope = createScope();

      const rows = await pipeRows<Row>(env, 'hourly_series', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        bucket_hours: 4,
        from_at: '2026-10-01T00:00:00Z',
        to_at: '2026-11-01T00:00:00Z',
      });

      expect(rows).toHaveLength(186);
    });

    it('accepts exactly 744 buckets of four hours', async () => {
      const scope = createScope();

      const rows = await pipeRows<Row>(env, 'hourly_series', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        bucket_hours: 4,
        from_at: '2026-01-01T00:00:00Z',
        to_at: '2026-05-05T00:00:00Z',
      });

      expect(rows).toHaveLength(744);
    });

    it('refuses more than 744 buckets', async () => {
      const scope = createScope();

      await expect(
        pipeRows<Row>(env, 'hourly_series', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          bucket_hours: 4,
          from_at: '2026-01-01T00:00:00Z',
          to_at: '2026-05-06T04:00:00Z',
        })
      ).rejects.toThrow(/744/);
    });

    it('counts the buckets of whole days as each local day cuts them, so days of five-hour buckets stop at 744', async () => {
      const scope = createScope();
      const days = (date_to: string) =>
        pipeRows<Row>(env, 'hourly_series', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          bucket_hours: 5,
          tz: 'UTC',
          date_from: '2026-01-01',
          date_to,
        });

      expect(await days('2026-05-28')).toHaveLength(740);
      await expect(days('2026-05-29')).rejects.toThrow(/744/);
    });

    it.each([0, 25])('refuses a bucket of %s hours', async bucket => {
      const scope = createScope();

      await expect(
        pipeRows<Row>(env, 'hourly_series', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          bucket_hours: bucket,
        })
      ).rejects.toThrow(/bucket/);
    });
  });

  describe('over whole days in a time zone', () => {
    type Labelled = Row & { label: string };

    const days = (
      scope: Scope,
      params: Readonly<Record<string, number | string>>
    ) =>
      waitForRow(
        () =>
          pipeRows<Labelled>(env, 'hourly_series', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            metric: 'pageviews',
            ...params,
          }),
        rows => rows.some(row => Number(row.value) > 0)
      );

    const labelled = (rows: readonly Labelled[]) =>
      rows.map(row => [row.label, Number(row.value)]);

    it('labels each hour of a local day on the local clock, from local midnight', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, '2026-11-17T00:10:00Z')]);

      const rows = await days(scope, {
        tz: 'Asia/Kolkata',
        date_from: '2026-11-17',
        date_to: '2026-11-17',
      });

      expect(rows).toHaveLength(24);
      expect(rows[0]).toMatchObject({
        hour: '2026-11-16 18:30:00',
        label: '2026-11-17 00:00:00',
      });
      expect(labelled(rows)[5]).toEqual(['2026-11-17 05:00:00', 1]);
    });

    it('keeps one bar an hour for up to eight days', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, '2026-11-10T10:00:00Z')]);

      const rows = await days(scope, {
        date_from: '2026-11-10',
        date_to: '2026-11-17',
      });

      expect(rows).toHaveLength(192);
    });

    it('cuts a longer range into four-hour buckets on the local clock', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, '2026-11-10T10:00:00Z')]);

      const rows = await days(scope, {
        tz: 'America/New_York',
        date_from: '2026-11-10',
        date_to: '2026-11-18',
      });

      expect(rows).toHaveLength(54);
      expect(labelled(rows).slice(0, 3)).toEqual([
        ['2026-11-10 00:00:00', 0],
        ['2026-11-10 04:00:00', 1],
        ['2026-11-10 08:00:00', 0],
      ]);
    });

    it('has 23 hours on the day the clocks go forward', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, '2026-03-29T01:10:00Z')]);

      const rows = await days(scope, {
        tz: 'Europe/Madrid',
        date_from: '2026-03-29',
        date_to: '2026-03-29',
      });

      expect(labelled(rows).slice(0, 4)).toEqual([
        ['2026-03-29 00:00:00', 0],
        ['2026-03-29 01:00:00', 0],
        ['2026-03-29 03:00:00', 1],
        ['2026-03-29 04:00:00', 0],
      ]);
      expect(rows).toHaveLength(23);
    });

    it('has 25 hours on the day the clocks go back, telling the repeated hour apart by its offset', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, '2026-10-25T01:10:00Z')]);

      const rows = await days(scope, {
        tz: 'Europe/Madrid',
        date_from: '2026-10-25',
        date_to: '2026-10-25',
      });

      expect(labelled(rows).slice(0, 5)).toEqual([
        ['2026-10-25 00:00:00', 0],
        ['2026-10-25 01:00:00', 0],
        ['2026-10-25 02:00:00+02:00', 0],
        ['2026-10-25 02:00:00+01:00', 1],
        ['2026-10-25 03:00:00', 0],
      ]);
      expect(rows).toHaveLength(25);
    });

    it('keeps bucket edges on the local clock across a clock change', async () => {
      const scope = createScope();
      await ingestEvents(env, [hitOn(scope, '2026-03-29T02:10:00Z')]);

      const rows = await days(scope, {
        tz: 'Europe/Madrid',
        date_from: '2026-03-29',
        date_to: '2026-03-29',
        bucket_hours: 4,
      });

      expect(labelled(rows)).toEqual([
        ['2026-03-29 00:00:00', 0],
        ['2026-03-29 04:00:00', 1],
        ['2026-03-29 08:00:00', 0],
        ['2026-03-29 12:00:00', 0],
        ['2026-03-29 16:00:00', 0],
        ['2026-03-29 20:00:00', 0],
      ]);
    });
  });

  describe('compared with another period', () => {
    type Paired = Row & {
      label: string;
      previous_hour: string | null;
      previous_label: string | null;
      previous_value: number | string | null;
      previous_sessions: number | string | null;
      previous_known: number | string | null;
      previous_anonymous: number | string | null;
      previous_pageviews: number | string | null;
    };

    const orNull = (value: number | string | null) =>
      value === null ? null : Number(value);

    const paired = (
      scope: Scope,
      params: Readonly<Record<string, number | string>>
    ) =>
      waitForRow(
        () =>
          pipeRows<Paired>(env, 'hourly_series', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            metric: 'pageviews',
            ...params,
          }),
        rows =>
          rows.some(row => Number(row.value) > 0) &&
          rows.some(row => Number(row.previous_value) > 0)
      );

    const pairs = (rows: readonly Paired[]) =>
      rows.map(row => [
        row.label,
        orNull(row.value),
        row.previous_label,
        orNull(row.previous_value),
      ]);

    it('pairs the hours of the spring-forward day with the same local hours the day before, leaving the missing hour empty', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-03-29T01:10:00Z'),
        hitOn(scope, '2026-03-28T01:10:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Europe/Madrid',
        date_from: '2026-03-29',
        date_to: '2026-03-29',
        compare: 'previous_period',
      });

      expect(rows).toHaveLength(24);
      expect(pairs(rows).slice(0, 5)).toEqual([
        ['2026-03-29 00:00:00', 0, '2026-03-28 00:00:00', 0],
        ['2026-03-29 01:00:00', 0, '2026-03-28 01:00:00', 0],
        ['2026-03-29 02:00:00', null, '2026-03-28 02:00:00', 1],
        ['2026-03-29 03:00:00', 1, '2026-03-28 03:00:00', 0],
        ['2026-03-29 04:00:00', 0, '2026-03-28 04:00:00', 0],
      ]);
      expect(rows[2]?.hour).toBeNull();
      expect(
        rows.every(row => row.label.slice(11) === row.previous_label?.slice(11))
      ).toBe(true);
    });

    it('gives the missing spring-forward hour no bar, even on a quiet day', async () => {
      const scope = createScope();

      const rows = await pipeRows<Paired>(env, 'hourly_series', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        tz: 'Europe/Madrid',
        date_from: '2026-03-29',
        date_to: '2026-03-29',
        compare: 'previous_period',
      });

      expect(rows.slice(1, 4).map(row => [row.value, row.bar_percent])).toEqual(
        [
          [0, 0],
          [null, null],
          [0, 0],
        ]
      );
    });

    it('pairs the first of the repeated hours on the fall-back day and leaves the second without a counterpart', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-10-25T01:10:00Z'),
        hitOn(scope, '2026-10-24T00:10:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Europe/Madrid',
        date_from: '2026-10-25',
        date_to: '2026-10-25',
        compare: 'previous_period',
      });

      expect(rows).toHaveLength(25);
      expect(pairs(rows).slice(1, 5)).toEqual([
        ['2026-10-25 01:00:00', 0, '2026-10-24 01:00:00', 0],
        ['2026-10-25 02:00:00+02:00', 0, '2026-10-24 02:00:00', 1],
        ['2026-10-25 02:00:00+01:00', 1, null, null],
        ['2026-10-25 03:00:00', 0, '2026-10-24 03:00:00', 0],
      ]);
      expect(rows[3]?.previous_hour).toBeNull();
    });

    it('labels the hour repeated only on the compared day apart from the real hour of the range', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-10-26T01:10:00Z'),
        hitOn(scope, '2026-10-25T01:10:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Europe/Madrid',
        date_from: '2026-10-26',
        date_to: '2026-10-26',
        compare: 'previous_period',
      });

      expect(rows).toHaveLength(25);
      expect(pairs(rows).slice(1, 5)).toEqual([
        ['2026-10-26 01:00:00', 0, '2026-10-25 01:00:00', 0],
        ['2026-10-26 02:00:00', 1, '2026-10-25 02:00:00+02:00', 0],
        ['2026-10-26 02:00:00+01:00', null, '2026-10-25 02:00:00+01:00', 1],
        ['2026-10-26 03:00:00', 0, '2026-10-25 03:00:00', 0],
      ]);
      expect(rows[3]?.hour).toBeNull();
      expect(new Set(rows.map(row => row.label)).size).toBe(rows.length);
    });

    it('labels the half hour repeated only on the compared day by its compared time, apart from the real hour of the range', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-04-05T15:40:00Z'),
        hitOn(scope, '2026-04-04T15:10:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Australia/Lord_Howe',
        date_from: '2026-04-06',
        date_to: '2026-04-06',
        compare: 'previous_period',
      });

      expect(rows).toHaveLength(25);
      expect(pairs(rows).slice(1, 4)).toEqual([
        ['2026-04-06 01:00:00', 0, '2026-04-05 01:00:00', 0],
        ['2026-04-06 01:30:00', null, '2026-04-05 01:30:00', 1],
        ['2026-04-06 02:00:00', 1, '2026-04-05 02:30:00', 0],
      ]);
      expect(new Set(rows.map(row => row.label)).size).toBe(rows.length);
    });

    it('ends a compared day that starts after a skipped midnight at its own end, not an hour into the range', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-09-07T03:10:00Z'),
        hitOn(scope, '2026-09-06T09:10:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'America/Santiago',
        date_from: '2026-09-07',
        date_to: '2026-09-07',
        compare: 'previous_period',
      });

      expect(rows).toHaveLength(24);
      expect(pairs(rows).slice(0, 2)).toEqual([
        ['2026-09-07 00:00:00', 1, null, null],
        ['2026-09-07 01:00:00', 0, '2026-09-06 01:00:00', 0],
      ]);
      expect(rows.every(row => row.label.startsWith('2026-09-07'))).toBe(true);
    });

    it('counts whole hours from local midnight across a half-hour clock change, so the hours after the clocks go forward start on the half hour', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-10-03T16:05:00Z'),
        hitOn(scope, '2026-10-02T15:40:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Australia/Lord_Howe',
        date_from: '2026-10-04',
        date_to: '2026-10-04',
        compare: 'previous_period',
      });

      expect(rows).toHaveLength(24);
      expect(pairs(rows).slice(1, 4)).toEqual([
        ['2026-10-04 01:00:00', 0, '2026-10-03 01:00:00', 0],
        ['2026-10-04 02:30:00', 1, '2026-10-03 02:00:00', 1],
        ['2026-10-04 03:30:00', 0, '2026-10-03 03:00:00', 0],
      ]);
    });

    it('counts whole hours from local midnight across a half-hour clock change, so the hour after the clocks go back starts at the repeated half hour and has no counterpart', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-04-04T15:45:00Z'),
        hitOn(scope, '2026-04-03T14:10:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Australia/Lord_Howe',
        date_from: '2026-04-05',
        date_to: '2026-04-05',
        compare: 'previous_period',
      });

      expect(rows).toHaveLength(25);
      expect(pairs(rows).slice(1, 4)).toEqual([
        ['2026-04-05 01:00:00', 0, '2026-04-04 01:00:00', 1],
        ['2026-04-05 01:30:00', 1, null, null],
        ['2026-04-05 02:30:00', 0, '2026-04-04 02:00:00', 0],
      ]);
    });

    it('starts compared days that would begin on a day the zone skipped on the day after but ends them where they would have ended, so each hour pairs a day later and the last compared day reads nothing', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2012-01-29T22:00:00Z'),
        hitOn(scope, '2011-12-30T22:00:00Z'),
        hitOn(scope, '2011-12-30T22:10:00Z'),
        hitOn(scope, '2011-12-31T22:00:00Z'),
        hitOn(scope, '2011-12-31T22:10:00Z'),
        hitOn(scope, '2011-12-31T22:20:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Pacific/Apia',
        date_from: '2012-01-30',
        date_to: '2012-01-31',
        compare: 'previous_month',
      });

      expect(rows).toHaveLength(48);
      expect([pairs(rows)[12], pairs(rows)[36]]).toEqual([
        ['2012-01-30 12:00:00', 1, '2011-12-31 12:00:00', 2],
        ['2012-01-31 12:00:00', 0, '2012-01-01 12:00:00', 0],
      ]);
    });

    it('pairs exact instants by the time elapsed since the start', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-11-17T17:10:00Z'),
        hitOn(scope, '2026-11-10T17:10:00Z'),
      ]);

      const rows = await paired(scope, {
        from_at: '2026-11-17T16:00:00Z',
        to_at: '2026-11-18T16:00:00Z',
        compare: 'previous_week',
      });

      expect(rows).toHaveLength(24);
      expect(pairs(rows).slice(0, 2)).toEqual([
        ['2026-11-17 16:00:00', 0, '2026-11-10 16:00:00', 0],
        ['2026-11-17 17:00:00', 1, '2026-11-10 17:00:00', 1],
      ]);
      expect(rows[1]?.previous_hour).toBe('2026-11-10 17:00:00');
    });

    it('pairs an exact window across a clock change by elapsed hours, so the hour after the skipped one meets the skipped hour of the week before', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        hitOn(scope, '2026-03-29T01:10:00Z'),
        hitOn(scope, '2026-03-29T01:20:00Z'),
        hitOn(scope, '2026-03-22T01:10:00Z'),
      ]);

      const rows = await paired(scope, {
        tz: 'Europe/Madrid',
        from_at: '2026-03-28T23:00:00Z',
        to_at: '2026-03-29T05:00:00Z',
        compare: 'previous_week',
      });

      expect(pairs(rows)).toEqual([
        ['2026-03-29 00:00:00', 0, '2026-03-22 00:00:00', 0],
        ['2026-03-29 01:00:00', 0, '2026-03-22 01:00:00', 0],
        ['2026-03-29 03:00:00', 2, '2026-03-22 02:00:00', 1],
        ['2026-03-29 04:00:00', 0, '2026-03-22 03:00:00', 0],
        ['2026-03-29 05:00:00', 0, '2026-03-22 04:00:00', 0],
        ['2026-03-29 06:00:00', 0, '2026-03-22 05:00:00', 0],
      ]);
    });

    it('carries every metric of the compared hour', async () => {
      const scope = createScope();
      const twoPages = crypto.randomUUID();
      const previousHit = (
        visitorId: string,
        options: { idMode?: string; sessionId?: string } = {}
      ) =>
        createPageHitEvent({
          ...scope,
          pathname: '/a',
          visitorId,
          idMode: options.idMode ?? 'persistent',
          now: new Date('2026-11-16T11:11:00Z'),
          ...(options.sessionId === undefined
            ? {}
            : { sessionId: options.sessionId }),
        });
      await ingestEvents(env, [
        previousHit('v-1', { sessionId: twoPages }),
        previousHit('v-1', { sessionId: twoPages }),
        previousHit('v-2'),
        previousHit('d-1', { idMode: 'daily_direct' }),
        hitOn(scope, '2026-11-16T12:10:00Z'),
      ]);

      const [row] = await waitForRow(
        () =>
          pipeRows<Paired>(env, 'hourly_series', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            metric: 'pageviews',
            from_at: '2026-11-16T12:00:00Z',
            to_at: '2026-11-16T13:00:00Z',
            compare: 'previous_period',
          }),
        rows => Number(rows[0]?.previous_value) === 4
      );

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
      await ingestEvents(env, [hitOn(scope, '2026-11-17T17:10:00Z')]);

      const rows = await waitForRow(
        () =>
          pipeRows<Paired>(env, 'hourly_series', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            date_from: '2026-11-17',
            date_to: '2026-11-17',
          }),
        data => data.some(row => Number(row.value) > 0)
      );

      expect(
        rows.every(
          row =>
            row.previous_hour === null &&
            row.previous_label === null &&
            row.previous_value === null &&
            row.previous_pageviews === null
        )
      ).toBe(true);
    });
  });

  it('refuses an end instant without a start instead of reading the default days', async () => {
    const scope = createScope();

    await expect(
      pipeRows(env, 'hourly_series', {
        tenant_id: scope.tenantId,
        to_at: '2026-11-17T00:00:00Z',
      })
    ).rejects.toThrow(/to_at ends an exact window, so it needs from_at/);
  });

  it('refuses an instant it cannot read instead of returning an empty series', async () => {
    const scope = createScope();

    await expect(
      pipeRows<Row>(env, 'hourly_series', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        from_at: 'tomorrow-ish',
      })
    ).rejects.toThrow();
  });

  it('leaves a crawler out by default and counts it with include_bots', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hitAt(scope, 'v-1', 3, 9),
      hitAt(scope, 'bot-1', 3, 9, { userAgent: CRAWLER }),
    ]);

    const withBots = await series(scope, 2, { include_bots: 1 });
    const without = await series(scope, 1);
    const onlyBots = await series(scope, 1, { device: 'bot' });

    expect(values(withBots)[9]).toBe(2);
    expect(values(without)[9]).toBe(1);
    expect(values(onlyBots)[9]).toBe(1);
  });

  it('slices by location', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      hitAt(scope, 'v-1', 3, 9, { location: 'ES' }),
      hitAt(scope, 'v-2', 3, 9, { location: 'FR' }),
    ]);

    const rows = await series(scope, 1, { location: 'ES' });

    expect(values(rows)[9]).toBe(1);
  });

  it('keeps one tenant out of another tenant series', async () => {
    const scope = createScope();
    const rival = createRivalTenant(scope);
    await ingestEvents(env, [
      hitAt(scope, 'v-1', 3, 9),
      hitAt(rival, 'v-2', 3, 9),
    ]);

    const rows = await series(scope, 1);

    expect(values(rows)[9]).toBe(1);
  });
});
