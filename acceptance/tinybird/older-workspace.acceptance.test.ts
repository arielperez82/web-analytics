import { describe, expect, inject, it } from 'vitest';

import {
  ALLOWED_ENDPOINTS,
  proxyEndpoint,
} from '../../apps/dashboard/src/lib/endpoint-proxy';
import { isMissingReport } from '../../apps/dashboard/src/lib/older-workspace';
import { unsupportedFilters } from '../../apps/dashboard/src/lib/report-filters';
import { workspaceFilters } from '../../apps/dashboard/src/lib/workspace-filters';
import { createScope } from '../../testing/tinybird/helpers/factories';

const VIEWER_FILTERS = {
  domain: 'a.example',
  location: 'ES',
  device: 'desktop',
  browser: 'chrome',
  source: 'google',
  channel: 'Paid',
  campaign: 'spring',
  page: '/pricing',
  include_bots: '1',
};

const EXACT_RANGE = {
  from_at: '2026-11-10T00:00:00Z',
  to_at: '2026-11-11T00:00:00Z',
};

const SUGGESTIONS = ['seen_page_paths', 'seen_event_names'];
const UNFILTERED = ['domains', 'tenants'];
const WITHOUT_EXACT_RANGE = [
  'current_visitors',
  'trend',
  'web_vitals_timeseries',
];

const askedOf = (name: string): URLSearchParams => {
  if (UNFILTERED.includes(name)) return new URLSearchParams();
  if (SUGGESTIONS.includes(name))
    return new URLSearchParams({ domain: VIEWER_FILTERS.domain });
  return new URLSearchParams(
    WITHOUT_EXACT_RANGE.includes(name)
      ? VIEWER_FILTERS
      : { ...VIEWER_FILTERS, ...EXACT_RANGE }
  );
};

describe('what the dashboard reads about a workspace, with its own read-only token', () => {
  const env = inject('tinybird');

  const dashboardAccess = async () => {
    const response = await fetch(`${env.host}/v0/tokens`, {
      headers: { Authorization: `Bearer ${env.token}` },
    });
    const { tokens } = (await response.json()) as {
      tokens: readonly { name: string; token: string }[];
    };
    const token = tokens.find(({ name }) => name === 'dashboard')?.token;
    if (token === undefined) throw new Error('no dashboard token');
    return { host: env.host, token };
  };

  it('knows a report the workspace does not have by what Tinybird answers', async () => {
    const { host, token } = await dashboardAccess();
    const name = 'a_report_from_the_future';
    const response = await fetch(`${host}/v0/pipes/${name}.json`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { error } = (await response.json()) as { error?: unknown };

    expect(isMissingReport({ name, status: response.status, error })).toBe(
      true
    );
  });

  it.each(ALLOWED_ENDPOINTS)(
    'finds that %s takes every filter the dashboard offers for it',
    async name => {
      const accepted = await workspaceFilters(await dashboardAccess());

      expect(
        unsupportedFilters(askedOf(name), accepted?.get(name) ?? new Set())
      ).toEqual([]);
      expect(accepted?.has(name)).toBe(true);
    }
  );

  it('finds that the goal reports take every kind of goal', async () => {
    const accepted = await workspaceFilters(await dashboardAccess());
    const goals = new URLSearchParams({
      goal_event: 'signup',
      goal_event_match: '[]',
    });

    ['conversions', 'conversion_summary'].forEach(name =>
      expect(
        unsupportedFilters(
          new URLSearchParams([...goals, ['goal_denominator', 'visitor']]),
          accepted?.get(name) ?? new Set()
        )
      ).toEqual([])
    );
    ['conversion_paths', 'conversion_flows'].forEach(name =>
      expect(
        unsupportedFilters(goals, accepted?.get(name) ?? new Set())
      ).toEqual([])
    );
  });

  it('refuses a filter a real report does not take, rather than answering without it', async () => {
    const result = await proxyEndpoint(
      {
        name: 'seen_page_paths',
        authenticated: true,
        query: new URLSearchParams({
          tenant_id: createScope().tenantId,
          source: 'google',
        }),
      },
      {
        tinybird: await dashboardAccess(),
        filtersOf: workspaceFilters,
        fetch: (url, init) => fetch(url, init),
      }
    );

    expect(result.status).toBe(501);
  });
});
