import { expect, type Page, test } from '@playwright/test';

import { type ApiRow, signIn, stubApi } from './support';

const figures = {
  domains: [{ domain: 'a.example' }],
  current_visitors: [{ sessions: 3 }],
  visitor_counts: [],
  engagement: [],
  series: [],
  top_locations: [],
  top_devices: [],
  top_browsers: [],
  top_sources: [],
  channels: [],
  conversions: [],
  conversion_summary: [],
};

const pageOf = (query: URLSearchParams): readonly ApiRow[] => [
  { pathname: `/only-on-${query.get('project') ?? 'nothing'}`, hits: 5 },
];

const project = (page: Page) => page.getByRole('combobox', { name: 'Project' });

test('choosing another project moves every request, the goals and the figures to it', async ({
  page,
}) => {
  const api = await stubApi(page, { ...figures, top_pages: pageOf });
  await signIn(page);
  await page.goto('/?domain=a.example&location=FR&days=30');
  await expect(project(page)).toHaveValue('acceptance');
  await expect(page.getByText('/only-on-acceptance')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Signed up/ })).toBeVisible();
  const before = api.requestsTo('top_pages').length;
  await project(page).focus();

  await project(page).selectOption({ label: 'Second site' });

  await expect(page.getByText('/only-on-second')).toBeVisible();
  await expect(page.getByText('/only-on-acceptance')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: /^Second goal/ })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Signed up/ })).toHaveCount(
    0
  );
  await expect(project(page)).toBeFocused();
  const after = api.requestsTo('top_pages').slice(before);
  expect(after.length).toBeGreaterThan(0);
  for (const query of after) {
    expect(query.get('project')).toBe('second');
    expect(query.has('domain')).toBe(false);
    expect(query.has('location')).toBe(false);
  }
  expect(new URL(page.url()).searchParams.get('days')).toBe('30');
});

test("a project whose workspace does not answer shows that, not the last project's figures", async ({
  page,
}) => {
  await stubApi(page, { ...figures, top_pages: pageOf });
  await signIn(page);
  await page.goto('/');
  await expect(page.getByText('/only-on-acceptance')).toBeVisible();
  await page.route('**/api/endpoints/top_pages*', route =>
    route.fulfill({ status: 502, json: { error: 'Upstream error' } })
  );

  await project(page).selectOption({ label: 'Second site' });

  await expect(page.getByText('Upstream error').first()).toBeVisible();
  await expect(page.getByText('/only-on-acceptance')).toHaveCount(0);
});

test('the project stays chosen across pages, settings and a reload', async ({
  page,
}) => {
  await stubApi(page, { ...figures, top_pages: pageOf });
  await signIn(page);
  await page.goto('/?project=second');

  await page.getByRole('link', { name: 'Pages', exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/pages\?.*project=second/);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings\?.*project=second/);
  await page.reload();

  await expect(project(page)).toHaveValue('second');
});

test('a link to a project the dashboard lacks says so, and the picker leads out of it', async ({
  page,
}) => {
  const api = await stubApi(page, { ...figures, top_pages: pageOf });
  await signIn(page);
  await expect(page.getByText('/only-on-acceptance')).toBeVisible();
  const before = api.requestsTo('top_pages').length;

  await page.goto('/?project=initech');

  await expect(page.locator('main').getByRole('alert')).toHaveText(
    'This dashboard has no project called initech.'
  );
  expect(api.requestsTo('top_pages')).toHaveLength(before);
  await project(page).selectOption({ label: 'Second site' });
  await expect(page.getByText('/only-on-second')).toBeVisible();
});

test('the page never carries a workspace, a tenant or a token to the browser', async ({
  page,
}) => {
  await stubApi(page, { ...figures, top_pages: pageOf });
  await signIn(page);

  const response = await page.goto('/');
  const html = (await response?.text()) ?? '';

  expect(html).toContain('Second site');
  for (const secret of [
    'unused-second-token',
    'SECOND_READ_TOKEN',
    'second-tenant',
    'http://127.0.0.1:1',
  ])
    expect(html).not.toContain(secret);
});

test('the API refuses an unknown or missing project once signed in, and says nothing of projects before', async ({
  page,
}) => {
  const ask = async (search: string) => {
    const response = await page.request.get(`/api/endpoints/domains${search}`);
    const body: unknown = await response.json();
    return { status: response.status(), body };
  };
  expect(await ask('?project=initech')).toEqual({
    status: 401,
    body: { error: 'Unauthorized' },
  });

  await stubApi(page, { ...figures, top_pages: pageOf });
  await signIn(page);

  expect(await ask('?project=initech')).toEqual({
    status: 400,
    body: { error: 'Unknown project' },
  });
  expect(await ask('')).toEqual({
    status: 400,
    body: { error: 'project is required' },
  });
});
