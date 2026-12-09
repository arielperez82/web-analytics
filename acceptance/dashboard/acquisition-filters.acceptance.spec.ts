import { expect, type Page, test } from '@playwright/test';

import { type ApiRow, pickFilter, signIn, stubApi } from './support';

test.use({ timezoneId: 'UTC' });

const fromGoogle = (query: URLSearchParams) =>
  query.get('source') === 'google.com';

const routes = {
  visitor_counts: (query: URLSearchParams): readonly ApiRow[] => [
    { sessions: fromGoogle(query) ? 37 : 410, known_visitors: 12 },
  ],
  engagement: (query: URLSearchParams): readonly ApiRow[] => [
    {
      pageviews: fromGoogle(query) ? 88 : 1234,
      bounce_rate_percent: 37.5,
      exit_rate_percent: null,
      avg_session_sec: 95,
    },
  ],
  series: [
    { label: '2026-11-10', current: 5, previousLabel: null, previous: null },
  ],
  top_pages: [
    { pathname: '/pricing', sessions: 14, hits: 20, bar_percent: 100 },
  ],
  top_sources: (query: URLSearchParams): readonly ApiRow[] =>
    fromGoogle(query)
      ? [{ referrer: 'google.com', sessions: 37, hits: 40, bar_percent: 100 }]
      : [
          { referrer: 'google.com', sessions: 37, hits: 40, bar_percent: 100 },
          { referrer: '', sessions: 20, hits: 25, bar_percent: 54 },
          { referrer: 'bing.com', sessions: 9, hits: 11, bar_percent: 24 },
        ],
  channels: [
    { channel: 'Organic Search', sessions: 46, hits: 51 },
    { channel: 'Direct', sessions: 20, hits: 25 },
  ],
  campaigns: [
    { utm: 'spring', campaign: 'spring', sessions: 7, hits: 9 },
    { utm: '(none)', campaign: '(none)', sessions: 59, hits: 67 },
  ],
  top_locations: [{ location: 'ES', sessions: 5, hits: 6, bar_percent: 100 }],
  top_devices: [{ device: 'desktop', sessions: 8, hits: 10, bar_percent: 100 }],
  top_browsers: [
    { browser: 'chrome', sessions: 8, hits: 10, bar_percent: 100 },
  ],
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

const sessionsFigure = (page: Page) =>
  page.getByRole('button', { name: /^Sessions/ }).first();

const filterField = (page: Page, title: string) =>
  page
    .getByRole('dialog', { name: 'Filters', includeHidden: true })
    .locator('.ds-combobox', {
      has: page.getByText(title, { exact: true }),
    })
    .locator('input');

const optionsOf = async (page: Page, title: string) => {
  await filterField(page, title).click();
  return page.getByRole('option').allTextContents();
};

test('the Filters menu offers the sources, channels and campaigns the API lists', async ({
  page,
}) => {
  await stubApi(page, routes);
  await signIn(page);

  await page.getByRole('button', { name: /^Filters/ }).click();

  await expect
    .poll(() => optionsOf(page, 'Source'))
    .toEqual(['google.com', 'bing.com']);
  await expect
    .poll(() => optionsOf(page, 'Channel'))
    .toEqual(['Organic Search', 'Direct']);
  await expect.poll(() => optionsOf(page, 'Campaign')).toEqual(['spring']);
});

test('a source is typed, picked from the keyboard and looked up by what was typed', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  await page.getByRole('button', { name: /^Filters/ }).click();

  await filterField(page, 'Source').pressSequentially('bing');
  await expect(page.getByRole('option', { name: 'bing.com' })).toBeVisible();
  await expect
    .poll(() => api.requestsTo('top_sources').at(-1)?.get('search'))
    .toBe('bing');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');

  await expect(
    page.getByRole('button', { name: 'Source: bing.com ×' })
  ).toBeVisible();
});

test('picking a source narrows every figure to the sessions from it, and its chip takes it off again', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  await expect(sessionsFigure(page)).toContainText('410');

  await pickFilter(page, 'Source', 'google.com');

  const chip = page.getByRole('button', { name: 'Source: google.com ×' });
  await expect(chip).toBeVisible();
  await expect(page).toHaveURL(/source=google\.com/);
  await expect(sessionsFigure(page)).toContainText('37');
  await expect
    .poll(() =>
      [
        'visitor_counts',
        'engagement',
        'series',
        'top_pages',
        'channels',
        'web_vitals_current',
      ].map(endpoint => api.requestsTo(endpoint).at(-1)?.get('source'))
    )
    .toEqual([
      'google.com',
      'google.com',
      'google.com',
      'google.com',
      'google.com',
      'google.com',
    ]);

  await chip.click();

  await expect(chip).toHaveCount(0);
  await expect(page).not.toHaveURL(/source=/);
  await expect(sessionsFigure(page)).toContainText('410');
});

test('a source picked on a page’s own screen narrows that page’s figures, keeping the page', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);
  await page.goto('/reports/paths?page=%2Fpricing&tz=UTC');
  await expect(
    page.getByRole('heading', { level: 1, name: '/pricing' })
  ).toBeVisible();

  await pickFilter(page, 'Source', 'google.com');

  await expect(
    page.getByRole('button', { name: 'Source: google.com ×' })
  ).toBeVisible();
  await expect(page).toHaveURL(/page=%2Fpricing/);
  await expect(sessionsFigure(page)).toContainText('37');
  await expect
    .poll(() => {
      const query = api.requestsTo('paths_to_page').at(-1);
      return [query?.get('source'), query?.get('page')];
    })
    .toEqual(['google.com', '/pricing']);
});

test.describe('at phone width', () => {
  test.use({ viewport: { width: 375, height: 700 }, hasTouch: true });

  test('the Filters menu holds long sources and campaigns without scrolling sideways', async ({
    page,
  }) => {
    const long = `spring-${'very-long-campaign-name-'.repeat(5)}`;
    await stubApi(page, {
      ...routes,
      top_sources: [
        {
          referrer: `${'subdomain.'.repeat(8)}example.com`,
          sessions: 3,
          hits: 4,
          bar_percent: 100,
        },
      ],
      campaigns: [{ utm: long, campaign: long, sessions: 7, hits: 9 }],
    });
    await signIn(page);

    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect.poll(() => optionsOf(page, 'Campaign')).toContain(long);
    const field = await filterField(page, 'Campaign').boundingBox();
    const list = await page.getByRole('listbox').boundingBox();

    expect((field?.x ?? 0) + (field?.width ?? Infinity)).toBeLessThanOrEqual(
      375
    );
    expect((list?.x ?? 0) + (list?.width ?? Infinity)).toBeLessThanOrEqual(375);
    expect(
      await page.evaluate<number>(
        'document.documentElement.scrollWidth - document.documentElement.clientWidth'
      )
    ).toBeLessThanOrEqual(0);
  });
});
