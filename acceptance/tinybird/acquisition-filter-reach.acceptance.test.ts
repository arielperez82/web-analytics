import { beforeAll, describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
  createWebVitalEvent,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Row = Record<string, number | string | null>;
type Rows = readonly Row[];

const today = new Date(Date.now() - 60_000).toISOString().slice(0, 10);
const range = { date_from: today, date_to: today };
const VITALS_PER_SESSION = 5;

const value = (row: Row | undefined, column: string): number =>
  Number(row?.[column] ?? 0);
const labelled =
  (label: string, wanted: string, column = 'sessions') =>
  (rows: Rows) =>
    value(
      rows.find(row => row[label] === wanted),
      column
    );
const first =
  (column: string) =>
  (rows: Rows): number =>
    value(
      rows.find(row => row[column] !== null),
      column
    );
const count = (rows: Rows): number => rows.length;

const STEPS = JSON.stringify([{ path: '/landing' }, { path: '/next' }]);

type Reach = {
  readonly pipe: string;
  readonly params: Readonly<Record<string, string>>;
  readonly measure: (rows: Rows) => number;
  readonly everyone: number;
  readonly narrowed?: number;
};

const REACH: readonly Reach[] = [
  {
    pipe: 'visitor_counts',
    params: {},
    measure: first('sessions'),
    everyone: 2,
  },
  { pipe: 'engagement', params: {}, measure: first('pageviews'), everyone: 4 },
  {
    pipe: 'daily_series',
    params: {},
    measure: labelled('date', today),
    everyone: 2,
  },
  {
    pipe: 'hourly_series',
    params: { bucket_hours: '24' },
    measure: first('sessions'),
    everyone: 2,
  },
  {
    pipe: 'daily_engagement_series',
    params: {},
    measure: first('session_count'),
    everyone: 2,
  },
  {
    pipe: 'hourly_engagement_series',
    params: { bucket_hours: '24' },
    measure: first('session_count'),
    everyone: 2,
  },
  {
    pipe: 'top_pages',
    params: {},
    measure: labelled('pathname', '/landing'),
    everyone: 2,
  },
  {
    pipe: 'top_sources',
    params: {},
    measure: labelled('referrer', ''),
    everyone: 2,
  },
  { pipe: 'top_locations', params: {}, measure: count, everyone: 2 },
  { pipe: 'top_devices', params: {}, measure: first('sessions'), everyone: 2 },
  { pipe: 'top_browsers', params: {}, measure: first('sessions'), everyone: 2 },
  { pipe: 'channels', params: {}, measure: count, everyone: 2 },
  {
    pipe: 'campaigns',
    params: { dimensions: 'campaign' },
    measure: count,
    everyone: 2,
  },
  {
    pipe: 'entry_pages',
    params: {},
    measure: labelled('pathname', '/landing'),
    everyone: 2,
  },
  {
    pipe: 'exit_pages',
    params: {},
    measure: labelled('pathname', '/next'),
    everyone: 2,
  },
  {
    pipe: 'next_pages',
    params: { pathname: '/landing' },
    measure: labelled('pathname', '/next'),
    everyone: 2,
  },
  {
    pipe: 'previous_pages',
    params: { pathname: '/next' },
    measure: labelled('pathname', '/landing'),
    everyone: 2,
  },
  {
    pipe: 'paths_to_page',
    params: { pathname: '/next' },
    measure: first('sessions'),
    everyone: 2,
  },
  {
    pipe: 'paths_from_page',
    params: { pathname: '/landing' },
    measure: first('sessions'),
    everyone: 2,
  },
  {
    pipe: 'conversion_summary',
    params: { goal_path: '/next' },
    measure: first('sessions'),
    everyone: 2,
  },
  {
    pipe: 'conversions',
    params: { goal_path: '/next' },
    measure: count,
    everyone: 2,
  },
  {
    pipe: 'funnel',
    params: { steps: STEPS },
    measure: first('sessions'),
    everyone: 2,
  },
  {
    pipe: 'conversion_paths',
    params: { goal_path: '/next' },
    measure: first('conversions'),
    everyone: 2,
  },
  {
    pipe: 'conversion_flows',
    params: { goal_path: '/next' },
    measure: first('conversions'),
    everyone: 2,
  },
  {
    pipe: 'web_vitals_current',
    params: {},
    measure: first('measurements'),
    everyone: 2 * VITALS_PER_SESSION,
  },
  {
    pipe: 'web_vitals_distribution',
    params: {},
    measure: first('total_measurements'),
    everyone: 2 * VITALS_PER_SESSION,
  },
  {
    pipe: 'web_vitals_timeseries',
    params: {},
    measure: first('measurements'),
    everyone: 2 * VITALS_PER_SESSION,
  },
  {
    pipe: 'web_vitals_routes',
    params: { min_measurements: '1', analysis_type: 'pathnames' },
    measure: first('lcp_avg'),
    everyone: 3000,
    narrowed: 1000,
  },
];

type Filter = {
  readonly name: string;
  readonly filter: Readonly<Record<string, string>>;
};

const FILTERS: readonly Filter[] = [
  { name: 'source', filter: { source: 'google.com' } },
  { name: 'channel', filter: { channel: 'Email' } },
  { name: 'campaign', filter: { campaign: 'spring' } },
];

describe.concurrent.each(FILTERS)(
  'the $name filter reaches every figure the dashboard shows',
  ({ filter }) => {
    const env = inject('tinybird');
    const scope: Scope = createScope();

    const read = (
      pipe: string,
      params: Readonly<Record<string, string>>
    ): Promise<Rows> =>
      pipeRows<Row>(env, pipe, {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        ...range,
        ...params,
      });

    const visit = (
      from: {
        readonly referrer: string;
        readonly location: string;
        readonly utm?: Readonly<Record<string, string>>;
      },
      lcp: number
    ) => {
      const sessionId = crypto.randomUUID();
      return [
        ...['/landing', '/next'].map((pathname, index) =>
          createPageHitEvent({
            ...scope,
            pathname,
            sessionId,
            location: from.location,
            offsetSeconds: index * 10,
            ...(index === 0 ? { referrer: from.referrer, utm: from.utm } : {}),
          })
        ),
        ...Array.from({ length: VITALS_PER_SESSION }, () =>
          createWebVitalEvent({
            ...scope,
            name: 'LCP',
            value: lcp,
            pathname: '/landing',
            sessionId,
            location: from.location,
          })
        ),
      ];
    };

    beforeAll(async () => {
      await ingestEvents(env, [
        ...visit(
          {
            referrer: 'https://google.com/',
            location: 'US',
            utm: {
              utm_source: 'newsletter',
              utm_medium: 'email',
              utm_campaign: 'spring',
            },
          },
          1000
        ),
        ...visit({ referrer: 'https://bing.com/', location: 'FR' }, 5000),
      ]);
      await waitForRow(
        () => read('web_vitals_current', {}),
        rows => value(rows[0], 'measurements') === 2 * VITALS_PER_SESSION
      );
      await waitForRow(
        () => read('visitor_counts', {}),
        rows => value(rows[0], 'sessions') === 2
      );
    });

    it.each(REACH)(
      '$pipe keeps only the session that arrived that way',
      async ({ pipe, params, measure, everyone, narrowed }) => {
        const unfiltered = measure(await read(pipe, params));
        const filtered = measure(await read(pipe, { ...params, ...filter }));

        expect(unfiltered).toBe(everyone);
        expect(filtered).not.toBe(unfiltered);
        expect(filtered).toBe(narrowed ?? everyone / 2);
      }
    );
  }
);

describe.concurrent(
  'every filter at once, compared with the period before',
  () => {
    const env = inject('tinybird');
    const scope: Scope = createScope();
    const everyFilter = {
      source: 'google.com',
      channel: 'Email',
      campaign: 'spring',
      page: '/landing',
      location: 'US',
      device: 'mobile-ios',
      browser: 'safari',
    };

    it.each(REACH)(
      '$pipe still answers, within the query size Tinybird allows',
      async ({ pipe, params }) => {
        const rows = await pipeRows<Row>(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...range,
          compare: 'previous_period',
          include_previous_period: 'true',
          ...params,
          ...everyFilter,
        });

        expect(Array.isArray(rows)).toBe(true);
      }
    );

    const HOUR_MS = 3_600_000;
    const dayAgo = new Date(
      Math.floor((Date.now() - 24 * HOUR_MS) / HOUR_MS) * HOUR_MS
    )
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z');
    const DAYS_ONLY = ['daily_series', 'daily_engagement_series'];

    it.each(REACH.filter(({ pipe }) => !DAYS_ONLY.includes(pipe)))(
      '$pipe still answers over the last 24 hours as exact instants',
      async ({ pipe, params }) => {
        const rows = await pipeRows<Row>(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          from_at: dayAgo,
          compare: 'previous_period',
          include_previous_period: 'true',
          ...params,
          ...everyFilter,
        });

        expect(Array.isArray(rows)).toBe(true);
      }
    );
  }
);
