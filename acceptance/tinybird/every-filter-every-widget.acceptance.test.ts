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

type Row = Record<string, unknown>;
type Params = Readonly<Record<string, string>>;

const today = new Date(Date.now() - 120_000).toISOString().slice(0, 10);
const range = { date_from: today, date_to: today };
const VITALS_PER_SESSION = 5;
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/605.1';
const DESKTOP_CHROME = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120';

type Visit = {
  readonly pages: readonly string[];
  readonly vitalsOn: string;
  readonly lcp: number;
  readonly referrer: string;
  readonly location: string;
  readonly userAgent: string;
  readonly utm?: Readonly<Record<string, string>>;
};

const ALIKE: Visit = {
  pages: ['/landing', '/only-alike', '/next'],
  vitalsOn: '/only-alike',
  lcp: 1000,
  referrer: 'https://google.com/',
  location: 'US',
  userAgent: IPHONE_SAFARI,
  utm: {
    utm_source: 'newsletter',
    utm_medium: 'email',
    utm_campaign: 'spring',
  },
};

const OTHER: Visit = {
  pages: ['/landing', '/next'],
  vitalsOn: '/landing',
  lcp: 5000,
  referrer: 'https://bing.com/',
  location: 'FR',
  userAgent: DESKTOP_CHROME,
};

const visit = (scope: Scope, from: Visit, now: Date) => {
  const sessionId = crypto.randomUUID();
  return [
    ...from.pages.map((pathname, index) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        location: from.location,
        userAgent: from.userAgent,
        offsetSeconds: index * 10,
        now,
        ...(index === 0 ? { referrer: from.referrer, utm: from.utm } : {}),
      })
    ),
    ...Array.from({ length: VITALS_PER_SESSION }, () =>
      createWebVitalEvent({
        ...scope,
        name: 'LCP',
        value: from.lcp,
        pathname: from.vitalsOn,
        sessionId,
        location: from.location,
        userAgent: from.userAgent,
        now,
      })
    ),
  ];
};

type Widget = {
  readonly pipe: string;
  readonly params: Params;
  readonly shape?: (rows: readonly Row[]) => readonly unknown[];
};

const STEPS = JSON.stringify([{ path: '/landing' }, { path: '/next' }]);

const WIDGETS: readonly Widget[] = [
  { pipe: 'visitor_counts', params: {} },
  { pipe: 'engagement', params: {} },
  { pipe: 'daily_series', params: {} },
  { pipe: 'hourly_series', params: { bucket_hours: '24' } },
  { pipe: 'daily_engagement_series', params: {} },
  { pipe: 'hourly_engagement_series', params: { bucket_hours: '24' } },
  { pipe: 'top_pages', params: {} },
  { pipe: 'top_sources', params: {} },
  { pipe: 'top_locations', params: {} },
  { pipe: 'top_devices', params: {} },
  { pipe: 'top_browsers', params: {} },
  { pipe: 'channels', params: {} },
  { pipe: 'campaigns', params: { dimensions: 'campaign' } },
  { pipe: 'entry_pages', params: {} },
  { pipe: 'exit_pages', params: {} },
  { pipe: 'next_pages', params: { pathname: '/landing' } },
  { pipe: 'previous_pages', params: { pathname: '/next' } },
  { pipe: 'paths_to_page', params: { pathname: '/next' } },
  { pipe: 'paths_from_page', params: { pathname: '/landing' } },
  { pipe: 'conversion_summary', params: { goal_path: '/next' } },
  { pipe: 'conversions', params: { goal_path: '/next' } },
  { pipe: 'funnel', params: { steps: STEPS } },
  { pipe: 'conversion_paths', params: { goal_path: '/next' } },
  { pipe: 'conversion_flows', params: { goal_path: '/next' } },
  { pipe: 'web_vitals_current', params: {} },
  { pipe: 'web_vitals_distribution', params: {} },
  { pipe: 'web_vitals_timeseries', params: {} },
  {
    pipe: 'web_vitals_routes',
    params: { min_measurements: '1', analysis_type: 'pathnames' },
  },
  { pipe: 'web_vitals_score', params: {} },
  { pipe: 'web_vitals_score_metrics', params: {} },
  {
    pipe: 'web_vitals_score_breakdown',
    params: { min_measurements: '1', dimension: 'page' },
  },
  { pipe: 'web_vitals_score_series', params: { min_measurements: '1' } },
];

const REALTIME_WIDGETS: readonly Widget[] = [
  { pipe: 'current_visitors', params: {} },
  {
    pipe: 'trend',
    params: {},
    shape: rows => rows.map(row => row.sessions).filter(Boolean),
  },
];

type Filter = {
  readonly name: string;
  readonly of: (site: string) => Params;
};

const FILTERS: readonly Filter[] = [
  { name: 'page', of: () => ({ page: '/only-alike' }) },
  { name: 'source', of: () => ({ source: 'google.com' }) },
  { name: 'channel', of: () => ({ channel: 'Email' }) },
  { name: 'campaign', of: () => ({ campaign: 'spring' }) },
  { name: 'country', of: () => ({ location: 'US' }) },
  { name: 'device', of: () => ({ device: 'mobile-ios' }) },
  { name: 'browser', of: () => ({ browser: 'safari' }) },
  { name: 'domain', of: site => ({ domain: site }) },
];

const shaped = (widget: Widget, rows: readonly Row[]): readonly unknown[] =>
  widget.shape
    ? widget.shape(rows)
    : rows
        .map(row =>
          JSON.stringify(
            Object.fromEntries(
              Object.entries(row).filter(
                ([key]) => key !== 'domain' && key !== 'tenant_id'
              )
            )
          )
        )
        .sort((a, b) => a.localeCompare(b));

const narrowing = (widgets: readonly Widget[]) => {
  const env = inject('tinybird');
  const both: Scope = createScope();
  const elsewhere: Scope = { ...createScope(), tenantId: both.tenantId };
  const alone: Scope = createScope();

  const read = (tenant: string, widget: Widget, params: Params) =>
    pipeRows<Row>(env, widget.pipe, {
      tenant_id: tenant,
      ...range,
      ...widget.params,
      ...params,
    });

  beforeAll(async () => {
    const now = new Date();
    await ingestEvents(env, [
      ...visit(both, ALIKE, now),
      ...visit(elsewhere, OTHER, now),
      ...visit(alone, ALIKE, now),
    ]);
    const settled = (tenant: string, sessions: number) =>
      waitForRow(
        () =>
          pipeRows<Row>(env, 'web_vitals_current', {
            tenant_id: tenant,
            ...range,
          }),
        rows =>
          rows.reduce((sum, row) => sum + Number(row.measurements ?? 0), 0) ===
          sessions * VITALS_PER_SESSION
      );
    await settled(both.tenantId, 2);
    await settled(alone.tenantId, 1);
    await waitForRow(
      () =>
        pipeRows<Row>(env, 'visitor_counts', {
          tenant_id: both.tenantId,
          ...range,
        }),
      rows => Number(rows[0]?.sessions) === 2
    );
  });

  describe.each(FILTERS)('$name', ({ of }) => {
    it.each(widgets)(
      '$pipe shows just what the matching visit alone shows',
      async widget => {
        const everyone = shaped(widget, await read(both.tenantId, widget, {}));
        const narrowed = shaped(
          widget,
          await read(both.tenantId, widget, of(both.domain))
        );
        const theVisitAlone = shaped(
          widget,
          await read(alone.tenantId, widget, of(alone.domain))
        );

        expect(narrowed).toEqual(theVisitAlone);
        expect(narrowed).not.toEqual(everyone);
      }
    );
  });
};

describe.concurrent(
  'every filter narrows the visitors online now and the last half hour, read while the visits are recent',
  () => {
    narrowing(REALTIME_WIDGETS);
  }
);

describe.concurrent(
  'every filter narrows every other widget the dashboard reads',
  () => {
    narrowing(WIDGETS);
  }
);
