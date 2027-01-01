import { describe, expect, inject, it } from 'vitest';

import { proxyEndpoint } from '../../apps/dashboard/src/lib/endpoint-proxy';
import { workspaceFilters } from '../../apps/dashboard/src/lib/workspace-filters';
import { FUNNEL_MAX_RANGE_DAYS } from '../../apps/tinybird/src/endpoints';
import {
  createPageHitEvent,
  createScope,
} from '../../testing/tinybird/helpers/factories';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Row = { hour: string; value: number | string };

const HOUR_MS = 60 * 60 * 1000;
const FROM = '2026-11-10T05:00:00Z';

describe.concurrent('dashboard proxy in front of Tinybird', () => {
  const env = inject('tinybird');

  it('carries bucket_hours through to hourly_series', async () => {
    const scope = createScope();
    const hit = (visitorId: string, hoursAfterFrom: number) =>
      createPageHitEvent({
        ...scope,
        pathname: '/a',
        visitorId,
        idMode: 'persistent',
        now: new Date(new Date(FROM).getTime() + hoursAfterFrom * HOUR_MS),
      });
    await ingestEvents(env, [hit('v-1', 1), hit('v-2', 5), hit('v-3', 6)]);

    const read = async () => {
      const result = await proxyEndpoint(
        {
          name: 'hourly_series',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            from_at: FROM,
            to_at: '2026-11-11T05:00:00Z',
            bucket_hours: '4',
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result.status).toBe(200);
      return (result.body as { data: readonly Row[] }).data;
    };

    const rows = await waitForRow(read, data =>
      data.some(row => Number(row.value) > 0)
    );

    expect(rows).toHaveLength(6);
    expect(rows.map(row => Number(row.value))).toEqual([1, 2, 0, 0, 0, 0]);
  });

  it('carries as_of through, so hourly_series closes an open window at the end of its hour', async () => {
    const scope = createScope();
    const result = await proxyEndpoint(
      {
        name: 'hourly_series',
        authenticated: true,
        query: new URLSearchParams({
          tenant_id: scope.tenantId,
          domain: scope.domain,
          from_at: FROM,
          as_of: '2026-11-10T10:30:00Z',
        }),
      },
      {
        tinybird: env,
        filtersOf: workspaceFilters,
        fetch: (url, init) => fetch(url, init),
      }
    );

    expect(result.status).toBe(200);
    expect((result.body as { data: readonly Row[] }).data).toHaveLength(6);
  });

  it.each([
    ['previous_period', 'date_from=2026-11-10&date_to=2026-11-12'],
    ['previous_week', 'date_from=2026-11-10&date_to=2026-11-12'],
    [
      'previous_period',
      'from_at=2026-11-10T05:00:00Z&to_at=2026-11-11T05:00:00Z&tz=America/New_York',
    ],
    ['previous_week', 'from_at=2026-11-10T05:00:00Z&tz=America/New_York'],
    ['previous_month', 'date_from=2026-03-29&date_to=2026-03-31'],
    ['previous_year', 'date_from=2028-02-29&date_to=2028-03-02'],
    [
      'previous_month',
      'from_at=2026-11-08T05:00:00Z&to_at=2026-11-09T05:00:00Z&tz=America/New_York',
    ],
  ])(
    'answers a compared request that names only %s and %s',
    async (compare, window) => {
      const scope = createScope();
      const result = await proxyEndpoint(
        {
          name: 'top_pages',
          authenticated: true,
          query: new URLSearchParams(
            `tenant_id=${scope.tenantId}&domain=${scope.domain}&${window}&include_previous_period=true&compare=${compare}`
          ),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );

      expect(result.status).toBe(200);
    }
  );

  it.each([
    [
      'a range one day too long',
      { date_from: '2025-11-17', date_to: '2026-11-18' },
    ],
    [
      'an end far off with the start left to the pipe',
      { date_to: '2099-01-01' },
    ],
  ])(
    'passes on the pipe refusing %s as a 400 the report can show',
    async (_label, range) => {
      const scope = createScope();
      const asked: string[] = [];
      const result = await proxyEndpoint(
        {
          name: 'funnel',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            steps: JSON.stringify([{ path: '/pricing' }, { path: '/signup' }]),
            ...range,
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: async (url, init) => {
            asked.push(String(url));
            return fetch(url, init);
          },
        }
      );
      const forwarded = asked
        .filter(url => url.includes('/funnel.json'))
        .map(url => Object.fromEntries(new URL(url).searchParams));
      expect(
        forwarded.map(params =>
          Object.entries(params).filter(([key]) => key.startsWith('date_'))
        )
      ).toEqual([Object.entries(range)]);
      expect(result).toEqual({
        status: 400,
        body: {
          error: `A funnel covers at most ${FUNNEL_MAX_RANGE_DAYS} days`,
        },
      });
    }
  );

  it.each([
    [
      `Conversion paths cover at most ${FUNNEL_MAX_RANGE_DAYS} days`,
      {
        goal_path: '/thanks',
        date_from: '2025-11-17',
        date_to: '2026-11-18',
      },
    ],
    [
      'Give exactly one of goal_path, goal_event or goal_event_match',
      { goal_path: '/thanks', goal_event: 'signup' },
    ],
  ])(
    'passes on conversion paths refusing with "%s" as a 400 the report can show',
    async (message, params) => {
      const scope = createScope();
      const result = await proxyEndpoint(
        {
          name: 'conversion_paths',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            ...params,
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );

      expect(result).toEqual({ status: 400, body: { error: message } });
    }
  );

  it('passes on conversion flows refusing too many pages per step as a 400 the report can show', async () => {
    const scope = createScope();
    const result = await proxyEndpoint(
      {
        name: 'conversion_flows',
        authenticated: true,
        query: new URLSearchParams({
          tenant_id: scope.tenantId,
          domain: scope.domain,
          goal_path: '/thanks',
          pages_per_step: '11',
        }),
      },
      {
        tinybird: env,
        filtersOf: workspaceFilters,
        fetch: (url, init) => fetch(url, init),
      }
    );

    expect(result).toEqual({
      status: 400,
      body: { error: 'pages_per_step must be 1 to 10' },
    });
  });

  it('answers compared conversion paths at the depth the dashboard asks for', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    await ingestEvents(
      env,
      ['/a', '/b', '/c', '/thanks'].map((pathname, index) =>
        createPageHitEvent({
          ...scope,
          pathname,
          sessionId,
          offsetSeconds: index * 30,
        })
      )
    );

    const read = async () => {
      const result = await proxyEndpoint(
        {
          name: 'conversion_paths',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            goal_path: '/thanks',
            depth: '2',
            include_previous_period: 'true',
            compare: 'previous_period',
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result.status).toBe(200);
      return (result.body as { data: readonly { steps: string[] }[] }).data;
    };

    const rows = await waitForRow(read, data => data.length > 0);

    expect(rows.map(row => row.steps)).toEqual([['/b', '/c']]);
  });

  it.each([
    ['date_from', { date_from: '1999-02-31', date_to: '2026-11-18' }],
    ['date_from', { date_from: '', date_to: '2026-11-18' }],
    ['date_from', { date_from: '2026-02-30', date_to: '2026-11-18' }],
    ['date_to', { date_from: '2026-11-01', date_to: 'tomorrow' }],
  ])(
    'refuses a funnel with a malformed %s as a 400 naming it',
    async (key, range) => {
      const scope = createScope();
      const result = await proxyEndpoint(
        {
          name: 'funnel',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            steps: JSON.stringify([{ path: '/pricing' }, { path: '/signup' }]),
            ...range,
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result).toEqual({
        status: 400,
        body: { error: `Invalid ${key}` },
      });
    }
  );

  it.each([
    [
      'The range must end after it starts',
      { date_from: '2026-11-10', date_to: '2026-11-09' },
    ],
    [
      'The compared period would start before 1970',
      { date_from: '1970-01-02', date_to: '1970-01-03' },
    ],
  ])(
    'passes on the pipe refusing a comparison as a 400: %s',
    async (message, range) => {
      const scope = createScope();
      const result = await proxyEndpoint(
        {
          name: 'top_pages',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            include_previous_period: 'true',
            compare: 'previous_period',
            ...range,
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result).toEqual({ status: 400, body: { error: message } });
    }
  );

  it.each(['hourly_series', 'hourly_engagement_series'])(
    'passes on %s refusing more than 744 buckets as a 400 the chart can show',
    async name => {
      const scope = createScope();
      const result = await proxyEndpoint(
        {
          name,
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            date_from: '2026-01-01',
            date_to: '2026-02-01',
            bucket_hours: '1',
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result).toEqual({
        status: 400,
        body: { error: 'An hourly series covers at most 744 buckets' },
      });
    }
  );

  it.each([
    [
      'hourly_series',
      'an exact window',
      { from_at: '2026-11-10T05:00:00Z', as_of: '2026-11-10T00:30:00Z' },
    ],
    [
      'hourly_engagement_series',
      'an exact window',
      { from_at: '2026-11-10T05:00:00Z', as_of: '2026-11-10T00:30:00Z' },
    ],
    [
      'hourly_series',
      'an exact window',
      { from_at: '2026-11-10T05:00:00Z', to_at: '2026-11-10T03:00:00Z' },
    ],
    [
      'hourly_series',
      'a day range',
      { date_from: '2026-11-10', date_to: '2026-11-07' },
    ],
    [
      'hourly_engagement_series',
      'a day range',
      { date_from: '2026-11-10', date_to: '2026-11-07' },
    ],
  ])(
    'passes on %s refusing %s that ends before it starts as a 400',
    async (name, _range, bounds) => {
      const scope = createScope();
      const result = await proxyEndpoint(
        {
          name,
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            ...bounds,
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result).toEqual({
        status: 400,
        body: { error: 'The range must end after it starts' },
      });
    }
  );

  it('compares an All Time funnel with the stretch before its first data day', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/pricing',
        sessionId,
        now: new Date('2026-11-09T12:00:00Z'),
      }),
      createPageHitEvent({
        ...scope,
        pathname: '/signup',
        sessionId,
        offsetSeconds: 30,
        now: new Date('2026-11-09T12:00:00Z'),
      }),
    ]);

    const read = async () => {
      const result = await proxyEndpoint(
        {
          name: 'funnel',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            steps: JSON.stringify([{ path: '/pricing' }, { path: '/signup' }]),
            date_from: '1970-01-01',
            date_to: '2026-11-12',
            include_previous_period: 'true',
            compare: 'previous_period',
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result.status).toBe(200);
      return (
        result.body as {
          data: readonly {
            sessions: number | string;
            previous_sessions: number | string;
          }[];
        }
      ).data;
    };

    const steps = await waitForRow(read, rows =>
      rows.some(row => Number(row.sessions) > 0)
    );

    expect(
      steps.map(row => [Number(row.sessions), Number(row.previous_sessions)])
    ).toEqual([
      [1, 0],
      [1, 0],
    ]);
  });

  it('answers a compared funnel with its steps as the dashboard writes them', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const events = [
      createPageHitEvent({ ...scope, pathname: '/pricing', sessionId }),
      createPageHitEvent({
        ...scope,
        pathname: '/signup',
        sessionId,
        offsetSeconds: 30,
      }),
    ];
    await ingestEvents(env, events);
    const dayOf = (index: number) =>
      (events[index]?.timestamp ?? '').slice(0, 10);

    const read = async () => {
      const result = await proxyEndpoint(
        {
          name: 'funnel',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            steps: JSON.stringify([{ path: '/pricing' }, { path: '/signup' }]),
            date_from: dayOf(0),
            date_to: dayOf(1),
            include_previous_period: 'true',
            compare: 'previous_period',
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result.status).toBe(200);
      return (
        result.body as {
          data: readonly { sessions: number; previous_sessions: number }[];
        }
      ).data;
    };

    const rows = await waitForRow(read, data =>
      data.some(row => Number(row.sessions) > 0)
    );

    expect(
      rows.map(row => [Number(row.sessions), Number(row.previous_sessions)])
    ).toEqual([
      [1, 0],
      [1, 0],
    ]);
  });

  it('reaches a page whose stored path is percent-encoded when the dashboard asks for it as the Pages card lists it', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      createPageHitEvent({ ...scope, pathname: '/caf%C3%A9' }),
      createPageHitEvent({ ...scope, pathname: '/café' }),
      createPageHitEvent({ ...scope, pathname: '/café' }),
    ]);

    const sessionsOn = async (page: string) => {
      const result = await proxyEndpoint(
        {
          name: 'visitor_counts',
          authenticated: true,
          query: new URLSearchParams({
            tenant_id: scope.tenantId,
            domain: scope.domain,
            page,
          }),
        },
        {
          tinybird: env,
          filtersOf: workspaceFilters,
          fetch: (url, init) => fetch(url, init),
        }
      );
      expect(result.status).toBe(200);
      return (result.body as { data: readonly { sessions: number }[] }).data;
    };
    await waitForRow(
      () => sessionsOn('/café'),
      data => Number(data[0]?.sessions) === 2
    );

    const rows = await sessionsOn('/caf%C3%A9');

    expect(Number(rows[0]?.sessions)).toBe(1);
  });

  it('passes on the score breakdown refusing a dimension it does not know as a 400 the screen can show', async () => {
    const scope = createScope();

    const result = await proxyEndpoint(
      {
        name: 'web_vitals_score_breakdown',
        authenticated: true,
        query: new URLSearchParams({
          tenant_id: scope.tenantId,
          days: '1',
          dimension: 'planet',
        }),
      },
      {
        tinybird: env,
        filtersOf: workspaceFilters,
        fetch: (url, init) => fetch(url, init),
      }
    );

    expect(result).toEqual({
      status: 400,
      body: {
        error: 'dimension must be one of route, page, device, browser, country',
      },
    });
  });
});
