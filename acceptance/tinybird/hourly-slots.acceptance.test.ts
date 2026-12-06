import { describe, expect, inject, it } from 'vitest';

import { createScope } from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';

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
});
