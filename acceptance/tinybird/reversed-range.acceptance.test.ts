import { describe, expect, inject, it } from 'vitest';

import { pipes } from '../../apps/tinybird/src/client';
import { createScope } from '../../testing/tinybird/helpers/factories';
import { queryPipe } from '../../testing/tinybird/helpers/tinybird-client';

const OTHER_REQUIRED_PARAMS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  conversions: { goal_path: '/thanks' },
  conversion_summary: { goal_path: '/thanks' },
  conversion_paths: { goal_path: '/thanks' },
  conversion_flows: { goal_path: '/thanks' },
  next_pages: { pathname: '/a' },
  previous_pages: { pathname: '/a' },
  paths_to_page: { pathname: '/a' },
  paths_from_page: { pathname: '/a' },
  funnel: { steps: JSON.stringify([{ path: '/a' }, { path: '/b' }]) },
};

const endpointsTaking = (...params: readonly string[]): readonly string[] =>
  Object.values(pipes)
    .filter(pipe => pipe.options.endpoint === true)
    .filter(pipe => params.every(param => param in (pipe.options.params ?? {})))
    .map(pipe => pipe._name);

const dayRangeEndpoints = endpointsTaking('date_from', 'date_to');
const exactWindowEndpoints = endpointsTaking('from_at', 'to_at');

const REVERSED_DAYS = { date_from: '2026-11-10', date_to: '2026-11-07' };
const REVERSED_WINDOW = {
  from_at: '2026-11-10T05:00:00Z',
  to_at: '2026-11-10T03:00:00Z',
};

describe.concurrent('a range that ends before it starts is refused', () => {
  const env = inject('tinybird');

  const read = (name: string, bounds: Readonly<Record<string, string>>) => {
    const scope = createScope();
    return queryPipe(env, name, {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...(OTHER_REQUIRED_PARAMS[name] ?? {}),
      ...bounds,
    });
  };

  it('covers the day reports and the exact-window reports', () => {
    expect(dayRangeEndpoints).toEqual(
      expect.arrayContaining([
        'visitor_counts',
        'engagement',
        'daily_series',
        'top_pages',
        'channels',
        'entry_pages',
        'funnel',
        'web_vitals_current',
        'web_vitals_timeseries',
      ])
    );
    expect(exactWindowEndpoints).toEqual(
      expect.arrayContaining(['visitor_counts', 'top_pages', 'hourly_series'])
    );
  });

  it.each(dayRangeEndpoints)('%s refuses days in reverse', async name => {
    await expect(read(name, REVERSED_DAYS)).rejects.toThrow(
      /failed with 400.*The range must end after it starts/s
    );
  });

  it.each(exactWindowEndpoints)(
    '%s refuses an exact window in reverse',
    async name => {
      await expect(read(name, REVERSED_WINDOW)).rejects.toThrow(
        /failed with 400.*The range must end after it starts/s
      );
    }
  );
});
