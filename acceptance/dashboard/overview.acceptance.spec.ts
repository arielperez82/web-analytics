import { expect, test } from '@playwright/test';

import {
  type ApiRow,
  keyFigureRows,
  labelsOf,
  pickFilter,
  signIn,
  stubApi,
} from './support';

test.use({ timezoneId: 'UTC' });

const counts: ApiRow = {
  known_visitors: 120,
  anonymous_visitors: 340,
  legacy_visitors: 5,
  sessions: 410,
  consented_sessions_percent: 41.5,
  previous_known_visitors: 100,
  previous_anonymous_visitors: 350,
  previous_sessions: 380,
  known_visitors_growth_percent: 20,
  anonymous_visitors_growth_percent: -2.86,
  sessions_growth_percent: 7.89,
  known_visitors_change: 20,
  anonymous_visitors_change: -10,
  sessions_change: 30,
};
const engagement: ApiRow = {
  pageviews: 1234,
  views_per_session: 3.01,
  bounce_rate_percent: 37.5,
  avg_session_sec: 95,
  previous_pageviews: 1000,
  previous_bounce_rate_percent: 39,
  previous_avg_session_sec: 95,
  pageviews_growth_percent: 23.4,
  bounce_rate_growth_percent: -3.85,
  avg_session_sec_growth_percent: 0,
  pageviews_change: 234,
  bounce_rate_change: -1.5,
  avg_session_sec_change: 0,
};
const locations: readonly ApiRow[] = [
  { location: 'ES', sessions: 10, hits: 30, bar_percent: 100 },
  { location: 'FR', sessions: 8, hits: 11, bar_percent: 41 },
];

const realExperienceScore = {
  form_factor: 'all',
  score: 72,
  band: 'needs_improvement',
  previous_score: 68,
  score_change: 4,
  weight_covered: 100,
  missing_metrics: [],
  measurements: 120,
};

const routes = {
  visitor_counts: [counts],
  engagement: [engagement],
  web_vitals_score: [realExperienceScore],
  series: (query: URLSearchParams): readonly ApiRow[] =>
    query.get('grain') === 'hour'
      ? [
          {
            label: '2026-11-10 09:00:00',
            current: 7,
            previousLabel: null,
            previous: null,
          },
          {
            label: '2026-11-10 10:00:00',
            current: 2,
            previousLabel: null,
            previous: null,
          },
        ]
      : [
          {
            label: '2026-11-10',
            current: 10,
            previousLabel: '2026-11-03',
            previous: 4,
          },
        ],
  top_locations: locations,
  top_devices: [],
  top_browsers: [],
  top_pages: [],
  top_sources: [],
  channels: [],
  conversions: [],
  conversion_summary: [],
  web_vitals_current: [
    {
      domain: 'a.example',
      metric_name: 'LCP',
      p75: 2100.5,
      units: 'ms',
      status: 'Good',
      previous_p75: 2300,
      p75_change: -199.5,
      p75_change_percent: -8.67,
    },
    {
      domain: 'a.example',
      metric_name: 'INP',
      p75: 320,
      units: 'ms',
      status: 'Needs Improvement',
      previous_p75: 250,
      p75_change: 70,
      p75_change_percent: 28,
    },
    {
      domain: 'a.example',
      metric_name: 'TTFB',
      p75: 400,
      units: 'ms',
      status: 'Good',
    },
  ],
};

test('the overview shows the figures the API computed', async ({ page }) => {
  await stubApi(page, routes);
  await signIn(page);

  await expect(
    page.getByRole('button', { name: 'Known visitors', exact: true })
  ).toContainText('+20% (+20)');
  await expect(
    page.getByRole('button', { name: 'Known visitors', exact: true })
  ).toContainText('Up');
  await expect(page.getByText('+7.89% (+30)')).toBeVisible();
  await expect(page.getByText('-3.85% (-1.5 pp)')).toBeVisible();
  await expect(page.getByText('1,234')).toBeVisible();
  await expect(page.getByText('37.5%', { exact: true })).toBeVisible();
});

test('the Speed panel comes last, after the breakdowns, and shows the API vitals on one line each', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await stubApi(page, routes);
  await signIn(page);

  const speed = page.locator('section.panel', {
    has: page.getByRole('heading', { level: 2, name: 'Speed', exact: true }),
  });
  await expect(speed.getByText('LCP p75')).toBeVisible();
  await expect(speed.getByText('INP p75')).toBeVisible();
  await expect(speed.getByText('TTFB p75')).toHaveCount(0);
  await expect(speed.getByText('2,100.5')).toBeVisible();
  await expect(speed.getByText('Needs Improvement')).toBeVisible();
  await expect(speed.getByText('-8.67% (-199.5)')).toBeVisible();
  await expect(speed.getByText(/^was /)).toHaveCount(0);

  const lcp = speed.locator('li.vital', { hasText: 'LCP p75' });
  const [figure, change, rating] = await Promise.all([
    lcp.locator('strong').boundingBox(),
    lcp.getByText('-8.67% (-199.5)').boundingBox(),
    lcp.locator('.ds-badge').last().boundingBox(),
  ]);
  expect(Math.abs((change?.y ?? -99) - (figure?.y ?? 0))).toBeLessThanOrEqual(
    8
  );
  expect(Math.abs((rating?.y ?? -99) - (figure?.y ?? 0))).toBeLessThanOrEqual(
    8
  );
  expect(change?.x ?? 0).toBeGreaterThan(figure?.x ?? 0);
  expect(rating?.x ?? 0).toBeGreaterThan(change?.x ?? 0);

  const tops = await Promise.all(
    [
      'Pages',
      'Sources',
      'Channels',
      'Locations',
      'Devices',
      'Browsers',
      'Speed',
    ].map(
      async name =>
        (
          await page
            .getByRole('heading', { level: 2, name, exact: true })
            .boundingBox()
        )?.y ?? -1
    )
  );
  expect(tops.at(-1)).toBeGreaterThan(Math.max(...tops.slice(0, -1)));
});

for (const width of [1280, 1920]) {
  test(`the conversion and breakdown panels sit at most two to a row at ${String(width)}px, so their figures have room`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubApi(page, routes);
    await signIn(page);
    await expect(
      page.getByRole('heading', { level: 2, name: 'Speed', exact: true })
    ).toBeVisible();

    for (const grid of await page.locator('main .grid').all()) {
      const panels = await grid.locator(':scope > *').all();
      const tops = await Promise.all(
        panels.map(async panel =>
          Math.round((await panel.boundingBox())?.y ?? -1)
        )
      );
      const widest = Math.max(
        ...tops.map(top => tops.filter(other => other === top).length)
      );
      expect(tops.length).toBeGreaterThan(1);
      expect(widest).toBe(2);
    }
  });
}

test('a screen reader hears each change with its sign and unit in words, while the screen keeps the short text', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);

  await expect(
    page.getByRole('button', { name: 'Bounce rate', exact: true })
  ).toHaveAccessibleDescription(
    /^37\.5% Down minus 3\.85 percent, minus 1\.5 percentage points vs previous period$/
  );
  await expect(
    page.getByRole('button', { name: 'Bounce rate', exact: true })
  ).toHaveAttribute('aria-pressed', 'false');
  await expect(
    page.getByRole('button', { name: 'Session duration', exact: true })
  ).toHaveAccessibleDescription(
    /^95s No change 0 percent, 0 seconds vs previous period$/
  );
  await expect(
    page.getByRole('button', { name: 'Known visitors', exact: true })
  ).toHaveAccessibleDescription(
    /^120 Up plus 20 percent, plus 20 vs previous period$/
  );
  await expect(page.getByText('-3.85% (-1.5 pp)')).toBeVisible();
  await expect(page.getByText('0% (0s)')).toBeVisible();
  await expect(page.getByText('+20% (+20)')).toBeVisible();
  for (const spoken of [
    'minus 3.85 percent, minus 1.5 percentage points',
    '0 percent, 0 seconds',
    'plus 20 percent, plus 20',
  ]) {
    const words = page.getByText(spoken, { exact: true });
    await expect(words).toHaveCSS('position', 'absolute');
    await expect(words).toHaveCSS('width', '1px');
    await expect(words).toHaveCSS('overflow', 'hidden');
  }
});

for (const width of [1280, 375]) {
  test(`at ${String(width)}px every key figure has its change directly beneath it, both right-aligned to the card edge`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubApi(page, routes);
    await signIn(page);
    const cards = page
      .getByRole('group', { name: 'Key figures' })
      .locator('.kpi');
    await expect(cards).toHaveCount(7);
    await expect(cards.first()).toContainText('+20% (+20)');

    const placements = await Promise.all(
      Array.from({ length: 7 }, async (_, index) => {
        const card = cards.nth(index);
        const edge = await card.locator('.kpi-label').boundingBox();
        const value = await card.locator('strong').boundingBox();
        const change = await card.locator('.delta > *').last().boundingBox();
        if (edge === null || value === null || change === null)
          throw new Error(`card ${String(index)} is not laid out`);
        const right = edge.x + edge.width;
        return {
          below: change.y >= value.y + value.height - 1,
          rightGap: Math.max(
            Math.abs(value.x + value.width - right),
            Math.abs(change.x + change.width - right)
          ),
        };
      })
    );

    expect(placements.every(placement => placement.below)).toBe(true);
    expect(
      Math.max(...placements.map(placement => placement.rightGap))
    ).toBeLessThanOrEqual(1);
  });
}

for (const width of [1280, 1920]) {
  test(`at ${String(width)}px the key figures sit in one row, from the visitors to the session duration and then the bounce rate, with the real experience score in the row below`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubApi(page, routes);
    await signIn(page);
    await expect(
      page.getByRole('button', { name: 'Known visitors', exact: true })
    ).toContainText('+20% (+20)');

    expect(labelsOf(await keyFigureRows(page))).toEqual([
      [
        'Known visitors',
        'Anonymous visitors',
        'Sessions',
        'Pageviews',
        'Session duration',
        'Bounce rate',
      ],
      ['Real experience score'],
    ]);
  });
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 700 } });

  test('the Entry pages card lists each page’s landing share beside its sessions, without the page scrolling sideways', async ({
    page,
  }) => {
    await stubApi(page, {
      ...routes,
      entry_pages: [
        {
          pathname: '/pricing',
          sessions: 40,
          bar_percent: 100,
          landing_share_percent: 25,
          bounce_rate_percent: 62.5,
        },
      ],
    });
    await signIn(page);
    const entryPages = page.locator('.panel').filter({
      has: page.getByRole('heading', { name: 'Entry pages', exact: true }),
    });

    await expect(
      entryPages.getByRole('row', { name: /\/pricing/ })
    ).toContainText('25%');
    await expect(
      entryPages.getByRole('columnheader', { name: 'Landing share' })
    ).toBeVisible();
    expect(
      await page.evaluate<number>(
        'document.documentElement.scrollWidth - document.documentElement.clientWidth'
      )
    ).toBeLessThanOrEqual(0);
  });
});

test('picking a country in the filter menu slices every widget by it', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);

  await pickFilter(page, 'Country', 'FR');

  await expect
    .poll(() =>
      [
        'visitor_counts',
        'engagement',
        'series',
        'top_pages',
        'web_vitals_current',
      ].map(endpoint => api.requestsTo(endpoint).at(-1)?.get('location'))
    )
    .toEqual(['FR', 'FR', 'FR', 'FR', 'FR']);
  await expect(page).toHaveURL(/location=FR/);
});

const BOT_AWARE = [
  'visitor_counts',
  'engagement',
  'series',
  'top_locations',
  'top_devices',
  'top_browsers',
  'top_pages',
  'top_sources',
  'channels',
  'conversions',
  'conversion_summary',
  'web_vitals_current',
];

test('bots are left out until the viewer includes them', async ({ page }) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  await expect(
    page.getByRole('button', { name: 'Known visitors', exact: true })
  ).toContainText('+20%');
  await expect(
    page.getByRole('button', { name: 'Known visitors', exact: true })
  ).toContainText('Up');
  for (const endpoint of BOT_AWARE) {
    expect(api.requestsTo(endpoint).at(-1)?.has('include_bots')).toBe(false);
  }

  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByRole('checkbox', { name: 'Include bots' }).click();

  await expect(
    page.getByRole('checkbox', { name: 'Include bots' })
  ).toBeChecked();

  await expect(page).toHaveURL(/bots=1/);
  await expect
    .poll(() =>
      BOT_AWARE.map(endpoint =>
        api.requestsTo(endpoint).at(-1)?.get('include_bots')
      )
    )
    .toEqual(BOT_AWARE.map(() => '1'));
});

test('speed insights apply the same filters as the overview', async ({
  page,
}) => {
  const api = await stubApi(page, {
    ...routes,
    web_vitals_score_metrics: [],
    web_vitals_score_series: [],
    web_vitals_score_breakdown: [],
  });
  await signIn(page);

  await page.goto('/speed?device=mobile-ios');

  await expect(
    page.getByRole('link', { name: 'Speed Insights' })
  ).toHaveAttribute('aria-current', 'page');
  await expect
    .poll(() => api.requestsTo('web_vitals_score').at(-1)?.get('device'))
    .toBe('mobile-ios');
  await expect(page.getByText('Device: mobile-ios ×')).not.toHaveClass(
    /inactive/
  );
  await expect(page.getByText(/don’t apply to Speed Insights/)).toHaveCount(0);
  await page.getByRole('button', { name: /^Filters/ }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Include bots' })
  ).toBeVisible();
  await expect(
    page.getByRole('banner').getByRole('group', { name: 'Compare to' })
  ).toBeVisible();
});

test('clicking a day on the chart shows that day hour by hour', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  await expect(page.getByText('Sessions per day')).toBeVisible();
  expect(
    api.requestsTo('series').filter(q => q.get('grain') === 'hour')
  ).toHaveLength(0);

  await page.getByRole('button', { name: /^2026-11-10: 10( ·|$)/ }).click();

  await expect(page).toHaveURL(/from=2026-11-10&to=2026-11-10/);
  await expect(page.getByText('Sessions per hour')).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^2026-11-10 09:00:00: 7( ·|$)/ })
  ).toBeVisible();
  const query = api.requestsTo('series').at(-1);
  expect(query?.get('grain')).toBe('hour');
  expect(query?.get('date_from')).toBe('2026-11-10');
  expect(query?.get('date_to')).toBe('2026-11-10');
});

test('See all opens the full report for that widget', async ({ page }) => {
  await stubApi(page, routes);
  await signIn(page);

  await page.getByRole('link', { name: 'See all' }).first().click();

  await expect(page).toHaveURL(/\/reports\//);
});

test('dropdowns leave room to the right of their caret', async ({ page }) => {
  await stubApi(page, { ...routes, domains: [{ domain: 'a.example' }] });
  await signIn(page);

  await expect(page.getByRole('combobox').first()).toHaveCSS(
    'padding-right',
    '30px'
  );
});

test('changing a filter does not move the layout below the chart', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);
  const panel = page.getByRole('heading', { name: /Sessions per day/ });
  await expect(panel).toBeVisible();
  await expect(page.getByText('Loading', { exact: true })).toHaveCount(0);
  const main = page.locator('main');
  const heightBefore = (await main.boundingBox())?.height;
  expect(heightBefore).toBeGreaterThan(0);

  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/api/series*', async route => {
    await gate;
    await route.fallback();
  });
  const held = page.waitForRequest('**/api/series*');
  await pickFilter(page, 'Country', 'ES');
  await held;
  await expect(
    page.getByText('Updating', { exact: true }).first()
  ).toBeAttached();
  await expect(page.getByText('Loading', { exact: true })).toHaveCount(0);
  const heightWhileLoading = (await main.boundingBox())?.height;
  release();

  expect(heightWhileLoading).toBe(heightBefore);
});

test('the chart has labelled axes', async ({ page }) => {
  await stubApi(page, routes);
  await signIn(page);

  const yAxis = page.getByRole('group', { name: 'Chart y axis' });
  await expect(yAxis.getByText('10', { exact: true })).toBeVisible();
  await expect(yAxis.getByText('0', { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole('group', { name: 'Chart x axis' })
      .getByText('Nov 10', { exact: true })
  ).toBeVisible();
});

test('every breakdown sits below the chart, with no separate filters section', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);

  await expect(page.getByRole('heading', { name: 'Breakdowns' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Filters', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Lists', exact: true })
  ).toHaveCount(0);
  const chart = await page
    .getByRole('group', { name: 'Sessions chart' })
    .boundingBox();
  const locations = await page
    .getByRole('heading', { name: 'Locations' })
    .boundingBox();
  expect(locations?.y).toBeGreaterThan(
    (chart?.y ?? Infinity) + (chart?.height ?? 0)
  );
});

test('says whether the figures are filtered, and by what', async ({ page }) => {
  await stubApi(page, routes);
  await signIn(page);

  await expect(page.getByText('Showing all traffic.')).toBeVisible();

  await pickFilter(page, 'Country', 'FR');

  await expect(page.getByText('Showing all traffic.')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Country: FR ×' })
  ).toBeVisible();
});

test('the chart granularity is chosen apart from what it counts', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  expect(
    api.requestsTo('series').filter(q => q.get('grain') === 'hour')
  ).toHaveLength(0);

  await page.getByRole('button', { name: 'Hour', exact: true }).click();

  await expect(page).toHaveURL(/grain=hour/);
  await expect(page.getByText('Sessions per hour')).toBeVisible();
  await expect
    .poll(
      () =>
        api.requestsTo('series').filter(q => q.get('grain') === 'hour').length
    )
    .toBeGreaterThanOrEqual(1);
  const asked = api.requestsTo('series').length;
  await page.getByRole('button', { name: 'Pageviews', exact: true }).click();
  await expect(page.getByText('Pageviews per hour')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(api.requestsTo('series')).toHaveLength(asked);
});

test('a month shows hours in four-hour buckets', async ({ page }) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  await page.goto('/?days=30');

  await page.getByRole('button', { name: 'Hour', exact: true }).click();

  await expect
    .poll(() => api.requestsTo('series').at(-1)?.get('grain'))
    .toBe('hour');
  await expect(page.getByText('Sessions per 4 hours')).toBeVisible();
});

test('hours are not offered for ninety days', async ({ page }) => {
  await stubApi(page, routes);
  await signIn(page);
  await page.goto('/?days=90');

  await expect(
    page.getByRole('button', { name: 'Hour', exact: true })
  ).toBeDisabled();
});

test('the comparison is chosen in the page header, the granularity on the chart', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);

  await expect(
    page.getByRole('banner').getByRole('group', { name: 'Compare to' })
  ).toBeVisible();
  await expect(
    page.getByRole('main').getByRole('group', { name: 'Compare to' })
  ).toHaveCount(0);
  await expect(
    page.getByRole('main').getByRole('group', { name: 'Chart granularity' })
  ).toBeVisible();
});

test('filtering lives in the Filters menu, not in the widgets', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);

  await expect(page.getByText('Click a row to filter')).toHaveCount(0);
  await page.getByRole('button', { name: /^Filters/ }).click();
  for (const name of [
    'Source',
    'Channel',
    'Campaign',
    'Country',
    'Device',
    'Browser',
  ]) {
    await expect(
      page.getByRole('combobox', { name, exact: true })
    ).toBeVisible();
  }
});

test('a shortcut stays in the link, and the API only ever sees dates', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);

  await page.getByRole('button', { name: /^More/ }).click();
  await page.getByRole('button', { name: 'This Week' }).click();

  await expect(page).toHaveURL(/range=this_week/);
  await expect
    .poll(() => api.requestsTo('visitor_counts').at(-1)?.get('date_from'))
    .toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const query = api.requestsTo('visitor_counts').at(-1);
  expect(query?.get('date_to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(query?.has('range')).toBe(false);
  expect(query?.has('days')).toBe(false);
});

const ZONE_AWARE = [
  'visitor_counts',
  'engagement',
  'series',
  'top_locations',
  'top_pages',
  'channels',
];

test.describe('time zone', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });

  test('the dashboard reads in the zone of the browser until the viewer picks another', async ({
    page,
  }) => {
    const api = await stubApi(page, routes);
    await signIn(page);
    const calendar = page.getByRole('button', { name: /^More/ });
    await expect(calendar).toBeVisible();
    await expect(calendar).not.toContainText('Asia/Tokyo');
    await calendar.click();
    await expect(page.getByLabel('Time zone')).toHaveValue('Asia/Tokyo');
    await expect
      .poll(() =>
        ZONE_AWARE.map(endpoint => api.requestsTo(endpoint).at(-1)?.get('tz'))
      )
      .toEqual(ZONE_AWARE.map(() => 'Asia/Tokyo'));

    await page.getByLabel('Time zone').selectOption('America/New_York');

    await expect(page).toHaveURL(/tz=America%2FNew_York/);
    await expect
      .poll(() =>
        ZONE_AWARE.map(endpoint => api.requestsTo(endpoint).at(-1)?.get('tz'))
      )
      .toEqual(ZONE_AWARE.map(() => 'America/New_York'));
  });

  test('anonymous visitors are described as counted per visitor day, behind the card’s info icon', async ({
    page,
  }) => {
    await stubApi(page, routes);
    await signIn(page);
    await page
      .getByRole('button', { name: 'About Anonymous visitors' })
      .click();

    await expect(
      page.getByText('which ends at each visitor’s own midnight')
    ).toBeVisible();
  });

  test('a key figure carries no mark, and its explanation opens from its info icon with the keyboard and closes with Escape', async ({
    page,
  }) => {
    await stubApi(page, routes);
    await signIn(page);
    const sessions = page.getByRole('button', {
      name: 'Sessions',
      exact: true,
    });
    const about = page.getByRole('button', { name: 'About Sessions' });
    const tip = page.getByRole('tooltip').filter({
      hasText: 'within 1% for large ones',
    });

    await expect(sessions.locator('strong')).not.toContainText('*');
    await sessions.focus();
    await expect(tip).toBeHidden();

    await about.focus();
    await page.keyboard.press('Enter');
    await expect(tip).toBeVisible();
    await expect(about).toHaveAttribute('aria-expanded', 'true');

    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(about).toBeFocused();

    await page.keyboard.press('Space');
    await expect(tip).toBeVisible();
  });

  test('a key figure explains nothing to a resting pointer; its info icon opens the explanation on click without picking the card, and a click again or outside closes it', async ({
    page,
  }) => {
    await stubApi(page, routes);
    await signIn(page);
    const known = page.getByRole('button', {
      name: 'Known visitors',
      exact: true,
    });
    const about = page.getByRole('button', { name: 'About Known visitors' });
    const tip = page.getByRole('tooltip').filter({
      hasText: 'Unique people, counted once across the range',
    });
    await expect(known).toContainText('+20% (+20)');

    await known.hover();
    await expect(about).toHaveAttribute('aria-expanded', 'false');
    await expect(tip).toBeHidden();

    await about.click();
    await expect(tip).toBeVisible();
    await expect(known).toHaveAttribute('aria-pressed', 'false');
    await about.click();
    await expect(tip).toBeHidden();

    await about.click();
    await expect(tip).toBeVisible();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(tip).toBeHidden();
    await expect(known).toHaveAttribute('aria-pressed', 'false');

    await known.click();
    await expect(known).toHaveAttribute('aria-pressed', 'true');
    await expect(tip).toBeHidden();
  });

  test('a key figure’s info icon looks small beside the label but takes a 24px tap', async ({
    page,
  }) => {
    await stubApi(page, routes);
    await signIn(page);
    const about = page.getByRole('button', { name: 'About Known visitors' });
    const label = page
      .getByRole('group', { name: 'Key figures' })
      .locator('.kpi-label')
      .first();

    const target = await about.boundingBox();
    const icon = await about.locator('svg').boundingBox();
    const row = await label.boundingBox();
    if (target === null || icon === null || row === null)
      throw new Error('info icon not laid out');

    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(24);
    expect(Math.max(icon.width, icon.height)).toBeLessThanOrEqual(14);
    expect(row.height).toBeLessThan(24);
  });
});

test('the chart is compared with the period before it until the viewer switches that off', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);

  await expect
    .poll(() => api.requestsTo('series').at(-1)?.get('compare'))
    .toBe('previous_period');
  expect(api.requestsTo('series').at(-1)?.has('compare_from')).toBe(false);
  await expect(page.getByLabel('Chart legend')).toContainText(
    'Previous period'
  );

  await page
    .getByRole('group', { name: 'Compare to' })
    .getByRole('button', { name: 'None' })
    .click();

  await expect(page).toHaveURL(/compare=off/);
  await expect
    .poll(() => api.requestsTo('series').at(-1)?.has('compare'))
    .toBe(false);
});

test('a control changes the URL with no page navigation, and the data requests follow the new URL', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  const navigations: string[] = [];
  page.on('request', request => {
    const headers = request.headers();
    const prefetch =
      headers['next-router-prefetch'] !== undefined ||
      headers['next-router-segment-prefetch'] !== undefined;
    if (
      request.isNavigationRequest() ||
      (headers.rsc !== undefined && !prefetch)
    )
      navigations.push(request.url());
  });

  await page.getByRole('button', { name: 'Last 24 Hours' }).click();

  await expect(page).toHaveURL(/range=last_24_hours/);
  await expect
    .poll(() => api.requestsTo('visitor_counts').at(-1)?.get('from_at'))
    .toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/);
  await expect
    .poll(() => api.requestsTo('series').at(-1)?.get('grain'))
    .toBe('hour');
  await page.waitForLoadState('networkidle');
  expect(navigations).toEqual([]);
});

test('the last 24 hours start on an exact hour for the cards and the chart alike', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);

  await page.getByRole('button', { name: 'Last 24 Hours' }).click();

  await expect(page).toHaveURL(/range=last_24_hours/);
  await expect(page).toHaveURL(/tz=UTC/);
  const exactHour = /^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/;
  await expect
    .poll(() => api.requestsTo('visitor_counts').at(-1)?.get('from_at'))
    .toMatch(exactHour);
  await expect
    .poll(() => api.requestsTo('series').at(-1)?.get('from_at'))
    .toMatch(exactHour);
  await expect
    .poll(() => api.requestsTo('series').at(-1)?.get('compare'))
    .toBe('previous_period');
  expect(api.requestsTo('series').at(-1)?.has('compare_from_at')).toBe(false);
  expect(api.requestsTo('series').at(-1)?.get('grain')).toBe('hour');
  await expect(
    page
      .getByRole('group', { name: 'Chart granularity' })
      .getByRole('button', { name: 'Day' })
  ).toBeDisabled();
  await expect(
    page.getByRole('heading', { name: 'Sessions per hour' })
  ).toBeVisible();
});

test('the breakdowns are compared with the period before, until the viewer switches that off', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);

  await expect
    .poll(() => api.requestsTo('top_locations').at(-1)?.get('compare'))
    .toBe('previous_period');
  expect(api.requestsTo('top_locations').at(-1)?.has('compare_from')).toBe(
    false
  );
  expect(
    api.requestsTo('top_locations').at(-1)?.get('include_previous_period')
  ).toBe('true');
  expect(
    api.requestsTo('channels').at(-1)?.get('include_previous_period')
  ).toBe('true');

  await page
    .getByRole('group', { name: 'Compare to' })
    .getByRole('button', { name: 'None' })
    .click();

  await expect
    .poll(() =>
      api.requestsTo('top_locations').at(-1)?.has('include_previous_period')
    )
    .toBe(false);
  expect(api.requestsTo('top_locations').at(-1)?.has('compare')).toBe(false);
});

for (const [label, choice] of [
  ['Previous week', 'previous_week'],
  ['Previous month', 'previous_month'],
  ['Previous year', 'previous_year'],
] as const) {
  test(`the breakdowns compare with the ${choice} when asked`, async ({
    page,
  }) => {
    const api = await stubApi(page, routes);
    await signIn(page);
    await page.getByRole('button', { name: 'Last 24 Hours' }).click();

    await page
      .getByRole('group', { name: 'Compare to' })
      .getByRole('button', { name: label })
      .click();

    await expect(page).toHaveURL(
      url => url.searchParams.get('compare') === choice
    );
    await expect
      .poll(() => api.requestsTo('top_locations').at(-1)?.get('compare'))
      .toBe(choice);
    expect(api.requestsTo('top_locations').at(-1)?.has('compare_from_at')).toBe(
      false
    );
  });
}

test('the key figures are compared with the period before, and show no change once the viewer switches that off', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  const sessions = page.getByRole('button', { name: 'Sessions', exact: true });

  await expect
    .poll(() => api.requestsTo('visitor_counts').at(-1)?.get('compare'))
    .toBe('previous_period');
  await expect
    .poll(() => api.requestsTo('engagement').at(-1)?.get('compare'))
    .toBe('previous_period');
  await expect(sessions).toContainText('+7.89% (+30)');
  await expect(page.getByText('-3.85% (-1.5 pp)')).toBeVisible();

  await page
    .getByRole('group', { name: 'Compare to' })
    .getByRole('button', { name: 'None' })
    .click();

  await expect
    .poll(() => api.requestsTo('visitor_counts').at(-1)?.has('compare'))
    .toBe(false);
  await expect
    .poll(() => api.requestsTo('engagement').at(-1)?.has('compare'))
    .toBe(false);
  await expect(sessions).toContainText('410');
  await expect(sessions).not.toContainText('+7.89% (+30)');
  await expect(page.getByText('-3.85% (-1.5 pp)')).toHaveCount(0);
});

for (const [label, choice] of [
  ['Previous week', 'previous_week'],
  ['Previous month', 'previous_month'],
  ['Previous year', 'previous_year'],
] as const) {
  test(`the key figures compare with the ${choice} when asked`, async ({
    page,
  }) => {
    const api = await stubApi(page, routes);
    await signIn(page);
    await page.getByRole('button', { name: 'Last 24 Hours' }).click();

    await page
      .getByRole('group', { name: 'Compare to' })
      .getByRole('button', { name: label })
      .click();

    await expect(page).toHaveURL(
      url => url.searchParams.get('compare') === choice
    );
    for (const endpoint of ['visitor_counts', 'engagement']) {
      await expect
        .poll(() => api.requestsTo(endpoint).at(-1)?.get('compare'))
        .toBe(choice);
      expect(api.requestsTo(endpoint).at(-1)?.has('compare_from_at')).toBe(
        false
      );
    }
  });
}
