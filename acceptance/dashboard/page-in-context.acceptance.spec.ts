import { expect, type Page, test } from '@playwright/test';

import { type ApiRow, signIn, stubApi } from './support';

const LONG_PAGE = `/docs/${'very-long-section-name/'.repeat(6)}install`;

const inContext = (query: URLSearchParams) => query.has('page');

const routes = {
  visitor_counts: (query: URLSearchParams): readonly ApiRow[] => [
    { sessions: inContext(query) ? 42 : 410, known_visitors: 12 },
  ],
  engagement: (query: URLSearchParams): readonly ApiRow[] => [
    inContext(query)
      ? {
          pageviews: 57,
          bounce_rate_percent: 25,
          exit_rate_percent: 60,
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

test('a page picked on the Pages card is put in context, and removing its chip brings the whole site back', async ({
  page,
}) => {
  const api = await stubApi(page, routes);
  await signIn(page);

  await pagesCard(page)
    .getByRole('link', { name: '/pricing', exact: true })
    .click();

  await expect(page).toHaveURL(/[?&]page=%2Fpricing(&|$)/);
  await expect(
    page.getByRole('heading', { level: 2, name: 'Page /pricing' })
  ).toBeVisible();
  const figures = page.getByRole('group', { name: 'Key figures' });
  await expect(
    figures.getByRole('button', { name: /^Exit rate/ })
  ).toContainText('60%');
  await expect(
    figures.getByRole('button', { name: /^Sessions/ })
  ).toContainText('42');
  await expect(page.getByText('/home', { exact: true })).toBeVisible();
  await expect(page.getByText('/signup', { exact: true })).toBeVisible();
  expect(
    api.requestsTo('engagement').some(query => query.get('page') === '/pricing')
  ).toBe(true);

  await figures.getByRole('button', { name: /^Exit rate/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Exit rate per day' })
  ).toBeVisible();

  await page.getByRole('button', { name: 'Page: /pricing ×' }).click();

  await expect(page).not.toHaveURL(/[?&]page=/);
  await expect(figures.getByRole('button', { name: /^Exit rate/ })).toHaveCount(
    0
  );
  await expect(
    figures.getByRole('button', { name: /^Sessions/ })
  ).toContainText('410');
  await expect(
    page.getByRole('heading', { name: 'Sessions per day' })
  ).toBeVisible();
});

test.describe('on a phone in the dark theme', () => {
  test.use({
    viewport: { width: 375, height: 700 },
    hasTouch: true,
    colorScheme: 'dark',
  });

  test('a long page in context wraps in the text colour, the page does not scroll sideways and its links are 44px tall', async ({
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
    const heading = page.locator('code.page-in-context');
    await expect(heading).toHaveText(LONG_PAGE);

    await expect(
      page
        .getByRole('group', { name: 'Key figures' })
        .getByRole('button', { name: /^Exit rate/ })
    ).toContainText('60%');
    await expect(page.getByText('/signup', { exact: true })).toBeVisible();
    const overflow = await page.evaluate<number>(
      'document.documentElement.scrollWidth - document.documentElement.clientWidth'
    );
    expect(overflow).toBeLessThanOrEqual(0);
    expect(
      await page.evaluate<boolean>(
        "getComputedStyle(document.querySelector('code.page-in-context')).color === getComputedStyle(document.body).color"
      )
    ).toBe(true);
    expect(
      await page.evaluate<boolean>(
        "matchMedia('(prefers-color-scheme: dark)').matches"
      )
    ).toBe(true);
  });
});
