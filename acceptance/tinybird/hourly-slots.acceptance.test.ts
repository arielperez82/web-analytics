import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Count = number | string | null;

type Slot = {
  hour: string | null;
  label: string;
  previous_hour: string | null;
  previous_label: string | null;
};

const CASES: readonly (readonly [string, Readonly<Record<string, string>>])[] =
  [
    [
      'the day the clocks go forward, against the day before',
      {
        tz: 'Europe/Madrid',
        date_from: '2026-03-29',
        date_to: '2026-03-29',
        compare: 'previous_period',
      },
    ],
    [
      'the day the clocks go back, against the day before',
      {
        tz: 'Europe/Madrid',
        date_from: '2026-10-25',
        date_to: '2026-10-25',
        compare: 'previous_period',
      },
    ],
    [
      'nine days in four-hour buckets, against the week before',
      {
        tz: 'America/New_York',
        date_from: '2026-11-01',
        date_to: '2026-11-09',
        compare: 'previous_week',
      },
    ],
    [
      'exact instants in a half-hour zone, against the window before',
      {
        tz: 'Asia/Kolkata',
        from_at: '2026-11-17T16:00:00Z',
        to_at: '2026-11-18T16:00:00Z',
        compare: 'previous_period',
      },
    ],
  ];

describe.concurrent('the hourly series and its engagement', () => {
  const env = inject('tinybird');

  const slots = async (
    pipe: string,
    params: Readonly<Record<string, string>>
  ): Promise<readonly Slot[]> => {
    const scope = createScope();
    const rows = await pipeRows<Slot>(env, pipe, {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...params,
    });
    return rows.map(({ hour, label, previous_hour, previous_label }) => ({
      hour,
      label,
      previous_hour,
      previous_label,
    }));
  };

  it.each(CASES)('name the same slots for %s', async (_name, params) => {
    const [counts, engagement] = await Promise.all([
      slots('hourly_series', params),
      slots('hourly_engagement_series', params),
    ]);

    expect(counts.length).toBeGreaterThan(0);
    expect(engagement).toEqual(counts);
  });

  describe.each([
    ['hourly_series', 'pageviews'],
    ['hourly_engagement_series', 'session_count'],
  ])('%s over two days after a half-hour clock change', (pipe, column) => {
    it('starts the next day at its own local midnight and counts its first half hour there', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        createPageHitEvent({
          ...scope,
          pathname: '/a',
          now: new Date('2026-10-04T13:10:00Z'),
        }),
      ]);

      const rows = await waitForRow(
        () =>
          pipeRows<Readonly<Record<string, Count>> & Slot>(env, pipe, {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            tz: 'Australia/Lord_Howe',
            date_from: '2026-10-04',
            date_to: '2026-10-05',
          }),
        found => found.some(row => Number(row[column]) > 0)
      );

      expect(rows).toHaveLength(48);
      expect(
        rows
          .slice(23, 26)
          .map(row => [row.label, row.hour, Number(row[column])])
      ).toEqual([
        ['2026-10-04 23:30:00', '2026-10-04 12:30:00', 0],
        ['2026-10-05 00:00:00', '2026-10-04 13:00:00', 1],
        ['2026-10-05 01:00:00', '2026-10-04 14:00:00', 0],
      ]);
    });
  });

  it.each(['hourly_series', 'hourly_engagement_series'])(
    '%s closes an open window at the end of the hour of the instant it is given, so two calls can agree',
    async pipe => {
      const rows = await slots(pipe, {
        tz: 'UTC',
        from_at: '2026-11-10T00:00:00Z',
        as_of: '2026-11-10T05:30:00Z',
        compare: 'previous_period',
      });

      expect(rows.map(row => [row.label, row.previous_label]).at(-1)).toEqual([
        '2026-11-10 05:00:00',
        '2026-11-09 23:00:00',
      ]);
      expect(rows).toHaveLength(6);
    }
  );

  it.each(['hourly_series', 'hourly_engagement_series'])(
    '%s lists the hours in the order they happen when the clocks go back two hours',
    async pipe => {
      const rows = await slots(pipe, {
        tz: 'Antarctica/Troll',
        date_from: '2026-10-25',
        date_to: '2026-10-25',
      });

      expect(rows.slice(0, 6).map(row => [row.hour, row.label])).toEqual([
        ['2026-10-24 22:00:00', '2026-10-25 00:00:00'],
        ['2026-10-24 23:00:00', '2026-10-25 01:00:00+02:00'],
        ['2026-10-25 00:00:00', '2026-10-25 02:00:00+02:00'],
        ['2026-10-25 01:00:00', '2026-10-25 01:00:00+00:00'],
        ['2026-10-25 02:00:00', '2026-10-25 02:00:00+00:00'],
        ['2026-10-25 03:00:00', '2026-10-25 03:00:00'],
      ]);
      expect(rows).toHaveLength(26);
    }
  );

  describe.each(['hourly_series', 'hourly_engagement_series'])(
    '%s caps the rows it shows at 744',
    pipe => {
      const month = (date_from: string, date_to: string) =>
        slots(pipe, {
          tz: 'Europe/Madrid',
          bucket_hours: '1',
          date_from,
          date_to,
          compare: 'previous_period',
        });

      it('refuses 744 hours compared with a month whose clocks went back, since the repeated hour makes 745 rows', async () => {
        await expect(month('2026-10-26', '2026-11-25')).rejects.toThrow(/744/);
      });

      it('shows 744 hours compared with a month without a clock change', async () => {
        expect(await month('2026-11-26', '2026-12-26')).toHaveLength(744);
      });
    }
  );

  describe('over nine days in four-hour buckets, against the week before', () => {
    type Counted = {
      label: string;
      hour: string | null;
      previous_label: string | null;
      previous_hour: string | null;
      current: number;
      previous: number | null;
    };

    const NINE_DAYS = {
      tz: 'America/New_York',
      date_from: '2026-11-01',
      date_to: '2026-11-09',
      compare: 'previous_week',
    };

    const hitsAt = (scope: Scope, at: string, count: number) =>
      Array.from({ length: count }, () =>
        createPageHitEvent({
          ...scope,
          pathname: '/a',
          now: new Date(Date.parse(at) + 60_000),
        })
      );

    const seed = (scope: Scope) =>
      ingestEvents(env, [
        ...hitsAt(scope, '2026-11-01T08:30:00Z', 1),
        ...hitsAt(scope, '2026-10-25T09:10:00Z', 2),
        ...hitsAt(scope, '2026-11-05T18:10:00Z', 3),
        ...hitsAt(scope, '2026-11-10T03:10:00Z', 4),
        ...hitsAt(scope, '2026-10-31T12:10:00Z', 5),
      ]);

    const orNull = (value: Count) => (value === null ? null : Number(value));

    const counted = async <Row extends Slot>(
      scope: Scope,
      pipe: string,
      params: Readonly<Record<string, string>>,
      count: (row: Row) => readonly [Count, Count]
    ): Promise<readonly Counted[]> => {
      const rows = await waitForRow(
        async () =>
          (
            await pipeRows<Row>(env, pipe, {
              tenant_id: scope.tenantId,
              domain: scope.domain,
              ...NINE_DAYS,
              ...params,
            })
          ).map(row => {
            const [current, previous] = count(row);
            return {
              label: row.label,
              hour: row.hour,
              previous_label: row.previous_label,
              previous_hour: row.previous_hour,
              current: Number(current),
              previous: orNull(previous),
            };
          }),
        rows =>
          rows.reduce((sum, row) => sum + row.current, 0) === 8 &&
          rows.reduce((sum, row) => sum + (row.previous ?? 0), 0) === 8
      );
      return rows;
    };

    const busy = (rows: readonly Counted[]) =>
      rows
        .filter(row => row.current > 0 || (row.previous ?? 0) > 0)
        .map(row => [row.label, row.current, row.previous_label, row.previous]);

    const BUSY = [
      ['2026-11-01 00:00:00', 1, '2026-10-25 00:00:00', 0],
      ['2026-11-01 04:00:00', 0, '2026-10-25 04:00:00', 2],
      ['2026-11-05 12:00:00', 3, '2026-10-29 12:00:00', 0],
      ['2026-11-07 08:00:00', 0, '2026-10-31 08:00:00', 5],
      ['2026-11-08 00:00:00', 0, '2026-11-01 00:00:00', 1],
      ['2026-11-09 20:00:00', 4, '2026-11-02 20:00:00', 0],
    ];

    const edges = (rows: readonly Counted[]) =>
      [rows[0], rows[1], rows[42]].map(row => [
        row?.label,
        row?.hour,
        row?.previous_label,
        row?.previous_hour,
      ]);

    const EDGES = [
      [
        '2026-11-01 00:00:00',
        '2026-11-01 04:00:00',
        '2026-10-25 00:00:00',
        '2026-10-25 04:00:00',
      ],
      [
        '2026-11-01 04:00:00',
        '2026-11-01 09:00:00',
        '2026-10-25 04:00:00',
        '2026-10-25 08:00:00',
      ],
      [
        '2026-11-08 00:00:00',
        '2026-11-08 05:00:00',
        '2026-11-01 00:00:00',
        '2026-11-01 04:00:00',
      ],
    ];

    it('counts each hit in the bucket of its local clock, on both sides of the pairing', async () => {
      const scope = createScope();
      await seed(scope);

      const rows = await counted<
        Slot & {
          value: number | string;
          previous_value: number | string | null;
        }
      >(scope, 'hourly_series', { metric: 'pageviews' }, row => [
        row.value,
        row.previous_value,
      ]);

      expect(rows).toHaveLength(54);
      expect(busy(rows)).toEqual(BUSY);
      expect(edges(rows)).toEqual(EDGES);
    });

    it('counts each session in the bucket of its local clock in the engagement series too', async () => {
      const scope = createScope();
      await seed(scope);

      const rows = await counted<
        Slot & {
          session_count: Count;
          previous_session_count: Count;
        }
      >(scope, 'hourly_engagement_series', {}, row => [
        row.session_count,
        row.previous_session_count,
      ]);

      expect(rows).toHaveLength(54);
      expect(busy(rows)).toEqual(BUSY);
      expect(edges(rows)).toEqual(EDGES);
    });
  });
});
