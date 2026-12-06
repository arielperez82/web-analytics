import { describe, expect, inject, it } from 'vitest';

import { queryPipe } from '../../testing/tinybird/helpers/tinybird-client';

type Choice =
  'previous_month' | 'previous_period' | 'previous_week' | 'previous_year';

type Window = {
  readonly current_from_at: string;
  readonly current_to_at: string;
  readonly previous_from: string;
  readonly previous_to: string;
  readonly previous_from_at: string;
  readonly previous_to_at: string;
};

type Params = Readonly<Record<string, string>>;

const NAMED: readonly Choice[] = [
  'previous_period',
  'previous_week',
  'previous_month',
  'previous_year',
];

const days = (date_from: string, date_to: string, tz = 'UTC'): Params => ({
  date_from,
  date_to,
  tz,
});

const hours = (from_at: string, to_at: string, tz = 'UTC'): Params => ({
  from_at,
  to_at,
  tz,
});

const DAY_CASES: readonly (readonly [
  string,
  Choice,
  Params,
  readonly [string, string],
])[] = [
  [
    'the previous period is right before and as long',
    'previous_period',
    days('2026-11-10', '2026-11-16'),
    ['2026-11-03', '2026-11-09'],
  ],
  [
    'a single day is compared with the day before',
    'previous_period',
    days('2026-11-18', '2026-11-18'),
    ['2026-11-17', '2026-11-17'],
  ],
  [
    'last week shifts the same days back a week',
    'previous_week',
    days('2026-11-10', '2026-11-16'),
    ['2026-11-03', '2026-11-09'],
  ],
  [
    'a long range reaches back across a month end',
    'previous_period',
    days('2026-03-01', '2026-03-30'),
    ['2026-01-30', '2026-02-28'],
  ],
  [
    'a whole month keeps its length',
    'previous_period',
    days('2026-03-01', '2026-03-31'),
    ['2026-01-29', '2026-02-28'],
  ],
  [
    'the previous period crosses a year end',
    'previous_period',
    days('2026-01-01', '2026-01-07'),
    ['2025-12-25', '2025-12-31'],
  ],
  [
    'last week counts a leap day',
    'previous_week',
    days('2028-03-01', '2028-03-07'),
    ['2028-02-23', '2028-02-29'],
  ],
  [
    'last week counts whole days across a clock change',
    'previous_week',
    days('2026-11-02', '2026-11-08', 'America/New_York'),
    ['2026-10-26', '2026-11-01'],
  ],
  [
    'the previous period counts whole days in a half-hour zone',
    'previous_period',
    days('2026-11-02', '2026-11-08', 'Asia/Kolkata'),
    ['2026-10-26', '2026-11-01'],
  ],
  [
    'last week shifts three days by seven, not by three',
    'previous_week',
    days('2026-11-10', '2026-11-12'),
    ['2026-11-03', '2026-11-05'],
  ],
  [
    'the previous period shifts three days by three',
    'previous_period',
    days('2026-11-10', '2026-11-12'),
    ['2026-11-07', '2026-11-09'],
  ],
  [
    'last week shifts a whole month by seven days',
    'previous_week',
    days('2026-11-01', '2026-11-30'),
    ['2026-10-25', '2026-11-23'],
  ],
  [
    'the previous period shifts a whole month by its length',
    'previous_period',
    days('2026-11-01', '2026-11-30'),
    ['2026-10-02', '2026-10-31'],
  ],
  [
    'this week so far is compared with the days right before Monday',
    'previous_period',
    days('2026-11-16', '2026-11-18'),
    ['2026-11-13', '2026-11-15'],
  ],
  [
    'this year so far is compared with as many days before January 1st',
    'previous_period',
    days('2026-01-01', '2026-11-18'),
    ['2025-02-13', '2025-12-31'],
  ],
  [
    'the previous month starts a month earlier and keeps the span',
    'previous_month',
    days('2026-11-01', '2026-11-27'),
    ['2026-10-01', '2026-10-27'],
  ],
  [
    'the previous year starts a year earlier and keeps the span',
    'previous_year',
    days('2026-11-01', '2026-11-27'),
    ['2025-11-01', '2025-11-27'],
  ],
  [
    'a start past the end of a shorter month moves to its last day',
    'previous_month',
    days('2026-03-29', '2026-03-31'),
    ['2026-02-28', '2026-03-02'],
  ],
  [
    'May 31 moves to April 30',
    'previous_month',
    days('2026-05-31', '2026-05-31'),
    ['2026-04-30', '2026-04-30'],
  ],
  [
    'the previous month crosses a year end',
    'previous_month',
    days('2026-01-15', '2026-01-20'),
    ['2025-12-15', '2025-12-20'],
  ],
  [
    'a leap day a year earlier moves to February 28',
    'previous_year',
    days('2028-02-29', '2028-03-02'),
    ['2027-02-28', '2027-03-02'],
  ],
  [
    'a span keeps the leap day of the earlier year',
    'previous_year',
    days('2029-02-28', '2029-03-01'),
    ['2028-02-28', '2028-02-29'],
  ],
  [
    'a month shift lands on February 29 in a leap year',
    'previous_month',
    days('2028-03-29', '2028-03-31'),
    ['2028-02-29', '2028-03-02'],
  ],
  [
    '2100 is a common year',
    'previous_month',
    days('2100-03-31', '2100-03-31'),
    ['2100-02-28', '2100-02-28'],
  ],
  [
    'August 31 stays on July 31',
    'previous_month',
    days('2026-08-31', '2026-08-31'),
    ['2026-07-31', '2026-07-31'],
  ],
  [
    'a window from March 31 moves to February 28 and keeps its span',
    'previous_month',
    days('2026-03-31', '2026-04-02'),
    ['2026-02-28', '2026-03-02'],
  ],
];

const HOUR_CASES: readonly (readonly [
  string,
  Choice,
  Params,
  readonly [string, string],
])[] = [
  [
    'the previous window is right before and as long',
    'previous_period',
    hours('2026-11-17T16:00:00Z', '2026-11-18T16:00:00Z'),
    ['2026-11-16T16:00:00Z', '2026-11-17T16:00:00Z'],
  ],
  [
    'last week starts at the same local time a week earlier',
    'previous_week',
    hours('2026-11-17T16:00:00Z', '2026-11-18T16:00:00Z'),
    ['2026-11-10T16:00:00Z', '2026-11-11T16:00:00Z'],
  ],
  [
    'last week keeps the local start across the fall clock change',
    'previous_week',
    hours('2026-11-08T05:00:00Z', '2026-11-09T05:00:00Z', 'America/New_York'),
    ['2026-11-01T04:00:00Z', '2026-11-02T04:00:00Z'],
  ],
  [
    'last week keeps the local start across the spring clock change',
    'previous_week',
    hours('2026-03-15T04:00:00Z', '2026-03-16T04:00:00Z', 'America/New_York'),
    ['2026-03-08T05:00:00Z', '2026-03-09T05:00:00Z'],
  ],
  [
    'the previous window is measured in elapsed hours across a clock change',
    'previous_period',
    hours('2026-11-02T05:00:00Z', '2026-11-03T05:00:00Z', 'America/New_York'),
    ['2026-11-01T05:00:00Z', '2026-11-02T05:00:00Z'],
  ],
  [
    'the local time is read in a half-hour zone',
    'previous_week',
    hours('2026-11-10T18:30:00Z', '2026-11-11T18:30:00Z', 'Asia/Kolkata'),
    ['2026-11-03T18:30:00Z', '2026-11-04T18:30:00Z'],
  ],
  [
    'a local start off midnight survives the spring clock change',
    'previous_week',
    hours('2026-03-15T07:30:00Z', '2026-03-16T07:30:00Z', 'America/New_York'),
    ['2026-03-08T07:30:00Z', '2026-03-09T07:30:00Z'],
  ],
  [
    'a local start inside the spring gap settles on the instant before it',
    'previous_week',
    hours('2026-03-15T06:30:00Z', '2026-03-16T06:30:00Z', 'America/New_York'),
    ['2026-03-08T06:30:00Z', '2026-03-09T06:30:00Z'],
  ],
  [
    'a local start that happens twice settles on its first occurrence',
    'previous_week',
    hours('2026-11-08T06:30:00Z', '2026-11-09T06:30:00Z', 'America/New_York'),
    ['2026-11-01T05:30:00Z', '2026-11-02T05:30:00Z'],
  ],
  [
    'last week goes back across a month end',
    'previous_week',
    hours('2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z'),
    ['2026-11-26T00:00:00Z', '2026-11-27T00:00:00Z'],
  ],
  [
    'instants with an offset are read as the instants they name',
    'previous_period',
    hours(
      '2026-11-17T17:00:00+01:00',
      '2026-11-18T17:00:00+01:00',
      'Europe/Madrid'
    ),
    ['2026-11-16T16:00:00Z', '2026-11-17T16:00:00Z'],
  ],
  [
    'the instants win over the days when both are given',
    'previous_period',
    {
      ...days('2026-11-17', '2026-11-18'),
      ...hours('2026-11-17T16:00:00Z', '2026-11-18T16:00:00Z'),
    },
    ['2026-11-16T16:00:00Z', '2026-11-17T16:00:00Z'],
  ],
  [
    'the previous month keeps the local start time and the span',
    'previous_month',
    hours('2026-11-17T16:00:00Z', '2026-11-18T16:00:00Z'),
    ['2026-10-17T16:00:00Z', '2026-10-18T16:00:00Z'],
  ],
  [
    'the previous year keeps the local start time and the span',
    'previous_year',
    hours('2026-11-17T16:00:00Z', '2026-11-18T16:00:00Z'),
    ['2025-11-17T16:00:00Z', '2025-11-18T16:00:00Z'],
  ],
  [
    'the previous month moves a start to the last day of a shorter month',
    'previous_month',
    hours('2026-03-30T10:00:00Z', '2026-03-31T10:00:00Z'),
    ['2026-02-28T10:00:00Z', '2026-03-01T10:00:00Z'],
  ],
  [
    'the previous year moves a leap day to February 28',
    'previous_year',
    hours('2028-02-29T10:00:00Z', '2028-03-01T10:00:00Z'),
    ['2027-02-28T10:00:00Z', '2027-03-01T10:00:00Z'],
  ],
  [
    'the previous month keeps the local start across a clock change',
    'previous_month',
    hours('2026-11-08T05:00:00Z', '2026-11-09T05:00:00Z', 'America/New_York'),
    ['2026-10-08T04:00:00Z', '2026-10-09T04:00:00Z'],
  ],
  [
    'the previous month keeps the local start across the spring change',
    'previous_month',
    hours('2026-04-08T04:00:00Z', '2026-04-09T04:00:00Z', 'America/New_York'),
    ['2026-03-08T05:00:00Z', '2026-03-09T05:00:00Z'],
  ],
  [
    'the previous year keeps the elapsed span across a clock change',
    'previous_year',
    hours('2026-11-02T05:00:00Z', '2026-11-03T05:00:00Z', 'America/New_York'),
    ['2025-11-02T04:00:00Z', '2025-11-03T04:00:00Z'],
  ],
  [
    'the previous month moves by the local day when it differs from the UTC day',
    'previous_month',
    hours('2026-03-30T18:30:00Z', '2026-03-31T18:30:00Z', 'Asia/Kolkata'),
    ['2026-02-27T18:30:00Z', '2026-02-28T18:30:00Z'],
  ],
  [
    'the previous year moves a local leap day when the UTC day is the 28th',
    'previous_year',
    hours('2028-02-28T18:30:00Z', '2028-02-29T18:30:00Z', 'Asia/Kolkata'),
    ['2027-02-27T18:30:00Z', '2027-02-28T18:30:00Z'],
  ],
];

describe.concurrent('the comparison a request names', () => {
  const env = inject('tinybird');

  const windowOf = async (params: Params): Promise<Window> => {
    const { data } = await queryPipe<Window>(env, 'compared_window', params);
    const [row] = data;
    if (row === undefined) throw new Error('compared_window answered no row');
    return row;
  };

  const elapsed = (from: string, to: string) =>
    Date.parse(to) - Date.parse(from);

  describe('in whole days', () => {
    it.each(DAY_CASES)('%s', async (_name, compare, current, expected) => {
      const window = await windowOf({ ...current, compare });
      expect([window.previous_from, window.previous_to]).toEqual(expected);
    });

    it.each(NAMED)('%s keeps the day count of the range', async compare => {
      const window = await windowOf({
        ...days('2026-03-29', '2026-05-02'),
        compare,
      });
      expect(
        elapsed(
          `${window.previous_from}T00:00:00Z`,
          `${window.previous_to}T00:00:00Z`
        )
      ).toBe(elapsed('2026-03-29T00:00:00Z', '2026-05-02T00:00:00Z'));
    });

    it('reads a whole local day from midnight to midnight in the zone', async () => {
      const window = await windowOf({
        ...days('2026-11-02', '2026-11-08', 'America/New_York'),
        compare: 'previous_week',
      });
      expect([window.previous_from_at, window.previous_to_at]).toEqual([
        '2026-10-26T04:00:00Z',
        '2026-11-02T05:00:00Z',
      ]);
    });
  });

  describe('in exact hours', () => {
    it.each(HOUR_CASES)('%s', async (_name, compare, current, expected) => {
      const window = await windowOf({ ...current, compare });
      expect([window.previous_from_at, window.previous_to_at]).toEqual(
        expected
      );
    });

    it.each(NAMED)('%s keeps the elapsed span', async compare => {
      const window = await windowOf({
        ...hours(
          '2026-03-07T10:00:00Z',
          '2026-03-09T10:00:00Z',
          'America/New_York'
        ),
        compare,
      });
      expect(elapsed(window.previous_from_at, window.previous_to_at)).toBe(
        elapsed('2026-03-07T10:00:00Z', '2026-03-09T10:00:00Z')
      );
    });

    it('closes an open window at the end of the current hour, as the range does', async () => {
      const window = await windowOf({
        from_at: '2026-11-17T16:00:00Z',
        compare: 'previous_period',
      });
      expect(elapsed(window.previous_from_at, window.previous_to_at)).toBe(
        elapsed(window.current_from_at, window.current_to_at)
      );
      expect(window.previous_to_at).toBe('2026-11-17T16:00:00Z');
    });
  });

  describe('refuses', () => {
    it('a comparison it does not know', async () => {
      await expect(
        windowOf({ ...days('2026-11-10', '2026-11-16'), compare: 'yesterday' })
      ).rejects.toThrow(
        /compare must be one of previous_period, previous_week, previous_month or previous_year/
      );
    });

    it('a named comparison given with the compared bounds as well', async () => {
      await expect(
        windowOf({
          ...days('2026-11-10', '2026-11-16'),
          compare: 'previous_week',
          compare_from: '2026-11-03',
          compare_to: '2026-11-09',
        })
      ).rejects.toThrow(/Give compare or the compared bounds, not both/);
    });

    it.each([
      ['days that end before they start', days('2026-11-10', '2026-11-09')],
      [
        'an exact window that ends before it starts',
        hours('2026-11-18T16:00:00Z', '2026-11-17T16:00:00Z'),
      ],
      [
        'an empty exact window',
        hours('2026-11-18T16:00:00Z', '2026-11-18T16:00:00Z'),
      ],
    ])('%s', async (_name, current) => {
      await expect(
        windowOf({ ...current, compare: 'previous_period' })
      ).rejects.toThrow(/compare needs a window that ends after it starts/);
    });

    it.each([
      [
        'the previous period',
        'previous_period',
        days('1970-01-01', '1970-01-03'),
      ],
      ['the previous year', 'previous_year', days('1970-06-01', '1970-06-03')],
      [
        'the previous period of an exact window',
        'previous_period',
        hours('1970-01-01T01:00:00Z', '1970-01-01T03:00:00Z'),
      ],
      [
        'the previous week of an exact window',
        'previous_week',
        hours('1970-01-03T00:00:00Z', '1970-01-03T02:00:00Z'),
      ],
    ])(
      '%s of a range that would start before 1970',
      async (_name, compare, current) => {
        await expect(windowOf({ ...current, compare })).rejects.toThrow(
          /The compared period would start before 1970/
        );
      }
    );
  });
});
