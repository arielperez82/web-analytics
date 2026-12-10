import { expect, type Page, test } from '@playwright/test';

import {
  type ApiRow,
  keyFigureRows,
  labelsOf,
  pickFilter,
  signIn,
  stubApi,
} from './support';

const LONG_PAGE = `/docs/${'very-long-section-name/'.repeat(6)}install`;

const onPage = (query: URLSearchParams) => query.has('page');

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
  web_vitals_score: [realExperienceScore],
  visitor_counts: (query: URLSearchParams): readonly ApiRow[] => [
    { sessions: onPage(query) ? 42 : 410, known_visitors: 12 },
  ],
  engagement: (query: URLSearchParams): readonly ApiRow[] => [
    onPage(query)
      ? {
          pageviews: 57,
          bounce_rate_percent: 25,
          exit_rate_percent: 60,
          entry_rate_percent: 45,
          landing_share_percent: 12.5,
          avg_session_sec: 80,
        }
      : {
          pageviews: 1234,
          bounce_rate_percent: 37.5,
          exit_rate_percent: null,
          avg_session_sec: 95,
        },
  ],
  series: [
    { label: '2026-11-10', current: 5, previousLabel: null, previous: null },
    { label: '2026-11-11', current: 9, previousLabel: null, previous: null },
  ],
  top_pages: [
    { pathname: '/pricing', sessions: 14, hits: 20, bar_percent: 100 },
    { pathname: LONG_PAGE, sessions: 6, hits: 9, bar_percent: 43 },
  ],
  top_sources: [
    { referrer: 'google.com', sessions: 7, hits: 9, bar_percent: 100 },
  ],
  channels: [{ channel: 'Organic Search', sessions: 7, hits: 9 }],
  campaigns: [],
  top_locations: (query: URLSearchParams): readonly ApiRow[] =>
    query.get('location') === 'FR'
      ? [{ location: 'FR', sessions: 3, hits: 4, bar_percent: 100 }]
      : [
          { location: 'ES', sessions: 5, hits: 6, bar_percent: 100 },
          { location: 'FR', sessions: 3, hits: 4, bar_percent: 60 },
        ],
  top_devices: [{ device: 'desktop', sessions: 8, hits: 10, bar_percent: 100 }],
  top_browsers: [
    { browser: 'chrome', sessions: 8, hits: 10, bar_percent: 100 },
  ],
  entry_pages: [],
  exit_pages: [],
  conversions: [],
  conversion_summary: [],
  web_vitals_current: [
    {
      domain: 'a.example',
      metric_name: 'LCP',
      p75: 2100,
      units: 'ms',
      status: 'Good',
    },
  ],
  paths_to_page: [
    {
      steps: ['(entry)', '/home', '/features'],
      sessions: 9,
      share_percent: 64,
      bar_percent: 100,
    },
  ],
  paths_from_page: [
    {
      steps: ['/signup', '(exit)'],
      sessions: 5,
      share_percent: 36,
      bar_percent: 100,
    },
  ],
  previous_pages: [
    { pathname: '/home', sessions: 9, bar_percent: 100, share_percent: 64 },
  ],
  next_pages: [
    { pathname: '/signup', sessions: 5, bar_percent: 100, share_percent: 36 },
  ],
};

const pagesCard = (page: Page) =>
  page.locator('.panel').filter({
    has: page.getByRole('heading', { name: 'Pages', exact: true }),
  });

const heading = (page: Page, name: string) =>
  page.getByRole('heading', { level: 2, name, exact: true });

const stepsOf = async (page: Page, list: string) =>
  page
    .getByRole('list', { name: list })
    .getByRole('list', { name: 'Steps' })
    .first()
    .getByRole('listitem')
    .allTextContents();

const overflowOf = (page: Page) =>
  page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth'
  );

test('a page on the Pages card opens its own screen: its key figures and chart, six widgets and its paths to and from it, and none of the overview’s other widgets', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);

  await pagesCard(page)
    .getByRole('link', { name: '/pricing', exact: true })
    .click();

  await expect(page).toHaveURL(/\/reports\/paths\?.*page=%2Fpricing/);
  await expect(
    page.getByRole('heading', { level: 1, name: '/pricing' })
  ).toBeVisible();
  const figures = page.getByRole('group', { name: 'Key figures' });
  await expect(
    figures.getByRole('button', { name: /^Exit rate/ })
  ).toContainText('60%');
  await expect(
    figures.getByRole('button', { name: /^Sessions/ })
  ).toContainText('42');
  for (const name of [
    'Sources',
    'Channels',
    'Campaigns',
    'Locations',
    'Devices',
    'Speed',
    'Paths to this page',
    'Paths from this page',
    'Previous pages',
    'Next pages',
  ])
    await expect(heading(page, name)).toBeVisible();
  for (const name of ['Pages', 'Browsers', 'Entry pages', 'Exit pages'])
    await expect(heading(page, name)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /^Conversions/ })).toHaveCount(
    0
  );
  expect(await stepsOf(page, 'Paths to this page')).toEqual([
    'Entry',
    '/home',
    '/features',
    'This page',
  ]);
  expect(await stepsOf(page, 'Paths from this page')).toEqual([
    'This page',
    '/signup',
    'Exit',
  ]);
  expect(api.requestsTo('top_sources').at(-1)?.get('page')).toBe('/pricing');
  expect(api.requestsTo('paths_from_page').at(-1)?.get('pathname')).toBe(
    '/pricing'
  );
  await expect(page.getByRole('button', { name: /^Page:/ })).toHaveCount(0);

  await figures.getByRole('button', { name: /^Exit rate/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Exit rate per day' })
  ).toBeVisible();
});

const ENCODED_PAGE = '/caf%C3%A9';

const onlyFor =
  (key: string, rows: readonly ApiRow[]) =>
  (query: URLSearchParams): readonly ApiRow[] =>
    query.get(key) === ENCODED_PAGE ? rows : [];

const encodedRoutes = {
  ...routes,
  top_pages: [
    { pathname: ENCODED_PAGE, sessions: 14, hits: 20, bar_percent: 100 },
    { pathname: '/café', sessions: 6, hits: 9, bar_percent: 43 },
  ],
  visitor_counts: (query: URLSearchParams): readonly ApiRow[] => [
    { sessions: query.get('page') === ENCODED_PAGE ? 42 : 0 },
  ],
  series: onlyFor('page', routes.series),
  paths_to_page: onlyFor('pathname', routes.paths_to_page),
  paths_from_page: onlyFor('pathname', routes.paths_from_page),
  previous_pages: onlyFor('pathname', routes.previous_pages),
  next_pages: onlyFor('pathname', routes.next_pages),
};

test('a page whose path is percent-encoded opens its own screen from the Pages card, titled as listed, with its figures, chart and paths', async ({
  page,
}) => {
  const api = await stubApi(page, encodedRoutes);
  await signIn(page);

  await pagesCard(page)
    .getByRole('link', { name: ENCODED_PAGE, exact: true })
    .click();

  await expect(page).toHaveURL(/\/reports\/paths\?.*page=%2Fcaf%25C3%25A9/);
  await expect(
    page.getByRole('heading', { level: 1, name: ENCODED_PAGE, exact: true })
  ).toBeVisible();
  await expect(
    page
      .getByRole('group', { name: 'Key figures' })
      .getByRole('button', { name: /^Sessions/ })
  ).toContainText('42');
  await expect(
    page
      .getByRole('group', { name: 'Sessions chart' })
      .getByRole('button', { name: /^2026-11-11: 9/ })
  ).toBeVisible();
  await expect
    .poll(() => stepsOf(page, 'Paths to this page'))
    .toEqual(['Entry', '/home', '/features', 'This page']);
  expect(await stepsOf(page, 'Paths from this page')).toEqual([
    'This page',
    '/signup',
    'Exit',
  ]);
  for (const [list, row] of [
    ['Previous pages', '/home'],
    ['Next pages', '/signup'],
  ] as const)
    await expect(
      page
        .locator('.panel')
        .filter({ has: heading(page, list) })
        .getByText(row, { exact: true })
    ).toBeVisible();
  expect(api.requestsTo('visitor_counts').at(-1)?.get('page')).toBe(
    ENCODED_PAGE
  );
  expect(api.requestsTo('next_pages').at(-1)?.get('pathname')).toBe(
    ENCODED_PAGE
  );
});

test('a page in the full Pages list opens its own screen too', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);
  await pagesCard(page).getByRole('link', { name: 'See all' }).click();
  await expect(page).toHaveURL(/\/reports\/pages/);

  await page.getByRole('link', { name: '/pricing', exact: true }).click();

  await expect(page).toHaveURL(/\/reports\/paths\?.*page=%2Fpricing/);
  await expect(heading(page, 'Paths to this page')).toBeVisible();
});

test('an old overview link that names a page lands on that page’s own screen, keeping its settings', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);

  await page.goto('/?days=30&page=%2Fpricing');

  await expect(page).toHaveURL(/\/reports\/paths\?.*days=30.*page=%2Fpricing/);
  await expect(
    page.getByRole('heading', { level: 1, name: '/pricing' })
  ).toBeVisible();
  await expect(heading(page, 'Paths from this page')).toBeVisible();
});

test('a country picked on a page’s screen narrows its figures and keeps the viewer there, and the sidebar leads back to the whole site', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  await pagesCard(page)
    .getByRole('link', { name: '/pricing', exact: true })
    .click();
  await expect(heading(page, 'Paths to this page')).toBeVisible();

  await pickFilter(page, 'Country', 'FR');

  await expect(page).toHaveURL(/\/reports\/paths\?.*location=FR/);
  await expect(page).toHaveURL(/page=%2Fpricing/);
  await expect(
    page.getByRole('button', { name: 'Country: FR ×' })
  ).toBeVisible();
  await expect
    .poll(() => api.requestsTo('paths_to_page').at(-1)?.get('location'))
    .toBe('FR');
  expect(api.requestsTo('paths_to_page').at(-1)?.get('page')).toBe('/pricing');

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Overview' })
    .click();

  await expect(page).toHaveURL(url => url.pathname === '/');
  await expect(page).not.toHaveURL(/page=/);
  await expect(heading(page, 'Browsers')).toBeVisible();
});

for (const width of [1280, 1920]) {
  test(`a page’s screen sets its panels at most two to a row at ${String(width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubApi(page, routes);
    await signIn(page);
    await page.goto('/reports/paths?page=%2Fpricing');
    await expect(heading(page, 'Next pages')).toBeVisible();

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

for (const width of [1280, 1920]) {
  test(`a page’s screen sets its key figures in two rows at ${String(width)}px: visitors to session duration, then bounce rate, landing share, entry rate and exit rate, lined up in columns`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubApi(page, routes);
    await signIn(page);
    await page.goto('/reports/paths?page=%2Fpricing');
    const figures = page.getByRole('group', { name: 'Key figures' });
    await expect(
      figures.getByRole('button', { name: /^Landing share/ })
    ).toContainText('12.5%');
    await expect(
      figures.getByRole('button', { name: /^Entry rate/ })
    ).toContainText('45%');

    const rows = await keyFigureRows(page);

    expect(labelsOf(rows)).toEqual([
      [
        'Known visitors',
        'Anonymous visitors',
        'Sessions',
        'Pageviews',
        'Session duration',
      ],
      [
        'Bounce rate',
        'Landing share',
        'Entry rate',
        'Exit rate',
        'Speed score',
      ],
    ]);
    expect(rows[1]?.map(card => card.x)).toEqual(rows[0]?.map(card => card.x));
  });
}

test('the landing share and entry rate cards each chart their figure when picked', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);
  await page.goto('/reports/paths?page=%2Fpricing');
  const figures = page.getByRole('group', { name: 'Key figures' });

  for (const name of ['Landing share', 'Entry rate']) {
    await figures.getByRole('button', { name, exact: true }).click();
    await expect(
      page.getByRole('heading', { name: `${name} per day` })
    ).toBeVisible();
    await expect(
      page
        .getByRole('group', { name: `${name} chart` })
        .getByRole('button', { name: /^2026-11-11: 9%/ })
    ).toBeVisible();
  }
});

test('only the cards with something to explain carry an info icon: landing share and entry rate explain nothing', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);
  await page.goto('/reports/paths?page=%2Fpricing');
  const figures = page.getByRole('group', { name: 'Key figures' });
  await expect(
    figures.getByRole('button', { name: 'Landing share', exact: true })
  ).toContainText('12.5%');

  await expect(figures.getByRole('button', { name: /^About / })).toHaveText(
    Array.from({ length: 7 }, () => '')
  );
  for (const name of ['Landing share', 'Entry rate']) {
    const card = figures
      .locator('.kpi')
      .filter({ has: page.getByRole('button', { name, exact: true }) });
    await card.hover();
    await expect(card.getByRole('button', { name: /^About / })).toHaveCount(0);
    await expect(
      card.getByRole('tooltip', { includeHidden: true })
    ).toHaveCount(0);
  }
  for (const name of [
    'Known visitors',
    'Anonymous visitors',
    'Sessions',
    'Pageviews',
    'Bounce rate',
    'Exit rate',
    'Speed score',
  ])
    await expect(
      figures.getByRole('button', { name: `About ${name}`, exact: true })
    ).toHaveCount(1);
});

test.describe('on a phone in the dark theme', () => {
  test.use({
    viewport: { width: 375, height: 700 },
    hasTouch: true,
    colorScheme: 'dark',
  });

  test('a long page’s screen wraps its title, does not scroll sideways, and the Pages links are 44px tall', async ({
    page,
  }) => {
    await stubApi(page, routes);
    await signIn(page);
    const link = pagesCard(page).getByRole('link', {
      name: '/pricing',
      exact: true,
    });
    await link.waitFor();
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);

    await pagesCard(page).getByRole('link', { name: LONG_PAGE }).click();

    const title = page.getByRole('heading', { level: 1, name: LONG_PAGE });
    await expect(title).toBeVisible();
    await expect(heading(page, 'Paths from this page')).toBeVisible();
    await expect(
      page
        .getByRole('group', { name: 'Key figures' })
        .getByRole('button', { name: /^Exit rate/ })
    ).toContainText('60%');
    await expect(
      page
        .getByRole('group', { name: 'Key figures' })
        .getByRole('button', { name: /^Landing share/ })
    ).toContainText('12.5%');
    expect((await title.boundingBox())?.width).toBeLessThanOrEqual(375 - 32);
    expect(await overflowOf(page)).toBeLessThanOrEqual(0);
    expect(
      await page.evaluate<boolean>(
        "matchMedia('(prefers-color-scheme: dark)').matches"
      )
    ).toBe(true);
  });
});
