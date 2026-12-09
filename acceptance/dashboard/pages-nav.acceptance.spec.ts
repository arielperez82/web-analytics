import { expect, type Page, test } from '@playwright/test';

import { type ApiRow, signIn, stubApi } from './support';

const manyPages = (query: URLSearchParams): readonly ApiRow[] =>
  Array.from({ length: Number(query.get('limit')) }, (_, index) => ({
    pathname: `/p${String(index)}`,
    sessions: 1,
    hits: 1,
    bar_percent: 1,
  }));

const routes = {
  visitor_counts: [{ sessions: 410, known_visitors: 12 }],
  engagement: [
    {
      pageviews: 1234,
      bounce_rate_percent: 37.5,
      exit_rate_percent: null,
      avg_session_sec: 95,
    },
  ],
  series: [
    { label: '2026-11-10', current: 5, previousLabel: null, previous: null },
  ],
  top_pages: manyPages,
  top_sources: [],
  channels: [],
  campaigns: [],
  top_locations: [],
  top_devices: [],
  top_browsers: [],
  entry_pages: [],
  exit_pages: [],
  conversions: [],
  conversion_summary: [],
  web_vitals_current: [],
  paths_to_page: [],
  paths_from_page: [],
  previous_pages: [],
  next_pages: [],
};

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Main' });

const pagesCard = (page: Page) =>
  page.locator('.panel').filter({
    has: page.getByRole('heading', { name: 'Pages', exact: true }),
  });

const overflowOf = (page: Page) =>
  page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth'
  );

test('Pages in the sidebar, right after Overview, opens the full list of pages, whose rows open a page’s own screen with Pages still current', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  await page.goto('/?days=30&location=FR');
  await expect(pagesCard(page).locator('tbody tr')).toHaveCount(10);
  const links = sidebar(page).getByRole('link');
  await expect(links.nth(0)).toHaveAccessibleName('Overview');
  await expect(links.nth(1)).toHaveAccessibleName('Pages');

  await sidebar(page).getByRole('link', { name: 'Pages' }).click();

  await expect(page).toHaveURL(url => url.pathname === '/reports/pages');
  await expect(page).toHaveURL(/days=30/);
  await expect(page).toHaveURL(/location=FR/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Pages' })
  ).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(100);
  await expect(page.getByRole('button', { name: 'Show more' })).toBeVisible();
  expect(api.requestsTo('top_pages').at(-1)?.get('limit')).toBe('100');
  await expect(
    sidebar(page).getByRole('link', { name: 'Pages' })
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    sidebar(page).getByRole('link', { name: 'Overview' })
  ).not.toHaveAttribute('aria-current', 'page');

  await page.getByRole('link', { name: '/p3', exact: true }).click();

  await expect(page).toHaveURL(/\/reports\/paths\?.*page=%2Fp3/);
  await expect(
    page.getByRole('heading', { level: 1, name: '/p3' })
  ).toBeVisible();
  await expect(
    sidebar(page).getByRole('link', { name: 'Pages' })
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    sidebar(page).getByRole('link', { name: 'Overview' })
  ).not.toHaveAttribute('aria-current', 'page');

  await page.getByRole('link', { name: '← Pages' }).click();

  await expect(page).toHaveURL(url => url.pathname === '/reports/pages');
  await expect(page).not.toHaveURL(/page=/);
  await expect(page).toHaveURL(/location=FR/);
});

test('the Overview is current again on its other full lists', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);

  await page.goto('/reports/locations');

  await expect(
    sidebar(page).getByRole('link', { name: 'Overview' })
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    sidebar(page).getByRole('link', { name: 'Pages' })
  ).not.toHaveAttribute('aria-current', 'page');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 700 }, hasTouch: true });

  test('the pages list does not scroll sideways and the Pages item is 44px tall', async ({
    page,
  }) => {
    await stubApi(page, routes);
    await signIn(page);
    await sidebar(page).getByRole('link', { name: 'Pages' }).click();

    await expect(page.locator('tbody tr')).toHaveCount(100);
    const item = sidebar(page).getByRole('link', { name: 'Pages' });
    await expect(item).toHaveAttribute('aria-current', 'page');
    expect((await item.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await overflowOf(page)).toBeLessThanOrEqual(0);
  });
});
