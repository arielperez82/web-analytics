import { expect, type Page, test } from '@playwright/test';

import { signIn, stubApi } from './support';

const figures = {
  domains: [{ domain: 'a.example' }],
  current_visitors: [{ sessions: 3 }],
  visitor_counts: [],
  engagement: [],
  series: [],
  top_pages: [{ pathname: '/every-source', hits: 5 }],
  top_locations: [],
  top_devices: [],
  top_browsers: [],
  top_sources: [{ referrer: 'google.com', sessions: 5, hits: 5 }],
  channels: [],
  conversions: [],
  conversion_summary: [],
};

const WHY = 'The workspace is older than this report';

const tooOld = (
  page: Page,
  endpoint: string,
  when: (query: URLSearchParams) => boolean = () => true
) =>
  page.route(`**/api/endpoints/${endpoint}?*`, route =>
    when(new URL(route.request().url()).searchParams)
      ? route.fulfill({ status: 501, json: { error: WHY } })
      : route.fallback()
  );

const panel = (page: Page, name: string) =>
  page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });

test('a report the workspace does not have says so, and the others still show', async ({
  page,
}) => {
  await stubApi(page, figures);
  await tooOld(page, 'top_locations');
  await signIn(page);
  await page.goto('/');

  const locations = panel(page, 'Locations');
  await expect(locations.getByText(WHY)).toBeVisible();
  await expect(locations.getByText(/Could not load/)).toHaveCount(0);
  await expect(locations.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await expect(page.getByText(WHY)).toHaveCount(1);
  await expect(panel(page, 'Pages').getByText('/every-source')).toBeVisible();
});

test('choosing a filter the workspace cannot apply takes the unfiltered figures away, and clearing it brings them back', async ({
  page,
}) => {
  await stubApi(page, figures);
  await tooOld(page, 'top_pages', query => query.has('source'));
  await signIn(page);
  await page.goto('/');
  await expect(panel(page, 'Pages').getByText('/every-source')).toBeVisible();

  await page.getByRole('button', { name: /Filters/ }).click();
  await page.getByRole('combobox', { name: 'Source' }).click();
  await page.getByRole('option', { name: 'google.com' }).click();

  await expect(panel(page, 'Pages').getByText(WHY)).toBeVisible();
  await expect(panel(page, 'Pages').getByText('/every-source')).toHaveCount(0);

  await page.getByRole('button', { name: /source.*google|google/i }).click();

  await expect(panel(page, 'Pages').getByText('/every-source')).toBeVisible();
});
