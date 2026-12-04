import { expect, test } from '@playwright/test';

import { type ApiRow, signIn, stubApi } from './support';

const STEPS = JSON.stringify([
  { path: '/' },
  { path: '/pricing' },
  { event: 'signup' },
]);

const funnelRows: readonly ApiRow[] = [
  {
    step: 1,
    sessions: 1200,
    percent_of_start: 100,
    percent_of_previous: null,
    dropped_sessions: 0,
    bar_percent: 100,
    previous_sessions: 1000,
    previous_percent_of_start: 100,
    percent_of_start_change: 0,
    sessions_change: 200,
    sessions_growth_percent: 21,
  },
  {
    step: 2,
    sessions: 300,
    percent_of_start: 27,
    percent_of_previous: 28,
    dropped_sessions: 911,
    bar_percent: 37,
    previous_sessions: 400,
    previous_percent_of_start: 40,
    percent_of_start_change: -15,
    sessions_change: -100,
    sessions_growth_percent: -25,
  },
  {
    step: 3,
    sessions: 42,
    percent_of_start: 3.7,
    percent_of_previous: 14,
    dropped_sessions: 263,
    bar_percent: 9,
    previous_sessions: 20,
    previous_percent_of_start: 2,
    percent_of_start_change: 1.5,
    sessions_change: 22,
    sessions_growth_percent: 110,
  },
];

const openFunnel = async (
  page: Parameters<typeof signIn>[0],
  search: string
): Promise<void> => {
  await signIn(page);
  await page.goto(`/funnels${search}`);
};

const stepsQuery = (): string => `?steps=${encodeURIComponent(STEPS)}`;

test('the sidebar leads to funnels, whose empty state opens an example funnel', async ({
  page,
}) => {
  const api = await stubApi(page, { funnel: funnelRows });
  await signIn(page);

  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Funnels' })
    .click();
  await expect(page).toHaveURL(/\/funnels/);
  await expect(page.getByRole('heading', { name: 'Funnels' })).toBeVisible();
  expect(api.requestsTo('funnel')).toHaveLength(0);

  await page.getByRole('link', { name: /example funnel/i }).click();

  await expect(page).toHaveURL(/steps=/);
  await expect(
    page.getByRole('list', { name: 'Funnel steps' }).getByRole('listitem')
  ).toHaveCount(3);
});

test('each step shows the API figures for sessions, share of the start and drop-off', async ({
  page,
}) => {
  const api = await stubApi(page, { funnel: funnelRows });
  await openFunnel(page, stepsQuery());

  const steps = page
    .getByRole('list', { name: 'Funnel steps' })
    .getByRole('listitem');
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText('/');
  await expect(steps.nth(0)).toContainText('1,200');
  await expect(steps.nth(0)).not.toContainText('dropped');
  await expect(steps.nth(1)).toContainText('/pricing');
  await expect(steps.nth(1)).toContainText('300');
  await expect(steps.nth(1)).toContainText('27% of start');
  await expect(steps.nth(1)).toContainText('911 dropped');
  await expect(steps.nth(2)).toContainText('signup');
  await expect(steps.nth(2)).toContainText('3.7% of start');
  await expect(steps.nth(2)).toContainText('263 dropped');
  await expect(steps.nth(1).locator('[data-bar]')).toHaveAttribute(
    'style',
    /height: 37%/
  );
  const query = api.requestsTo('funnel').at(-1);
  expect(JSON.parse(query?.get('steps') ?? 'null')).toEqual(JSON.parse(STEPS));
});

test('a compared funnel shows a change badge per step from the API', async ({
  page,
}) => {
  const api = await stubApi(page, { funnel: funnelRows });
  await openFunnel(page, stepsQuery());

  const steps = page
    .getByRole('list', { name: 'Funnel steps' })
    .getByRole('listitem');
  await expect(steps.nth(0)).toContainText('+21% (+200)');
  await expect(steps.nth(1)).toContainText('-15 pp');
  await expect(steps.nth(2)).toContainText('+1.5 pp');
  const query = api.requestsTo('funnel').at(-1);
  expect(query?.get('include_previous_period')).toBe('true');
  expect(query?.get('compare')).toBe('previous_period');
});

test('a funnel with compare off shows no change and asks for no comparison', async ({
  page,
}) => {
  const api = await stubApi(page, { funnel: funnelRows });
  await openFunnel(page, `?compare=off&steps=${encodeURIComponent(STEPS)}`);

  const steps = page
    .getByRole('list', { name: 'Funnel steps' })
    .getByRole('listitem');
  await expect(steps.nth(1)).toContainText('27% of start');
  await expect(steps.nth(0)).not.toContainText('+21% (+200)');
  await expect(steps.nth(1)).not.toContainText('-15 pp');
  const query = api.requestsTo('funnel').at(-1);
  expect(query?.get('include_previous_period')).toBeNull();
  expect(query?.get('compare')).toBeNull();
});

test('the steps stay in the URL when the date range changes', async ({
  page,
}) => {
  const api = await stubApi(page, { funnel: funnelRows });
  await openFunnel(page, stepsQuery());
  await expect(
    page.getByRole('list', { name: 'Funnel steps' }).getByRole('listitem')
  ).toHaveCount(3);
  const firstFrom = api.requestsTo('funnel').at(-1)?.get('date_from');

  await page
    .getByRole('group', { name: 'Quick ranges' })
    .getByRole('button', { name: 'Last 30 Days' })
    .click();

  await expect(page).toHaveURL(/days=30/);
  expect(new URL(page.url()).searchParams.get('steps')).toBe(STEPS);
  await expect
    .poll(() => api.requestsTo('funnel').at(-1)?.get('date_from'))
    .not.toBe(firstFrom);
  const latest = api.requestsTo('funnel').at(-1);
  expect(JSON.parse(latest?.get('steps') ?? 'null')).toEqual(JSON.parse(STEPS));
});

test('invalid steps explain what is wrong and ask the API for nothing', async ({
  page,
}) => {
  const api = await stubApi(page, { funnel: funnelRows });
  await openFunnel(page, `?steps=${encodeURIComponent('[{"path":"/"}]')}`);

  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'give 2 to 8 steps'
  );
  expect(api.requestsTo('funnel')).toHaveLength(0);
});

test('a funnel nobody started says so instead of drawing empty bars', async ({
  page,
}) => {
  await stubApi(page, {
    funnel: [
      {
        step: 1,
        sessions: 0,
        percent_of_start: null,
        percent_of_previous: null,
        dropped_sessions: 0,
        bar_percent: 0,
      },
      {
        step: 2,
        sessions: 0,
        percent_of_start: null,
        percent_of_previous: null,
        dropped_sessions: 0,
        bar_percent: 0,
      },
    ],
  });
  await openFunnel(page, `?compare=off&steps=${encodeURIComponent(STEPS)}`);

  await expect(
    page.getByText(/No sessions reached the first step/)
  ).toBeVisible();
  await expect(page.getByRole('list', { name: 'Funnel steps' })).toHaveCount(0);
});

test('an eight-step funnel with long names does not scroll sideways on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const steps = Array.from({ length: 8 }, (_, index) => ({
    path: `/a-very-long-section-name/with-a-deep-path/step-${index + 1}`,
  }));
  await stubApi(page, {
    funnel: steps.map((_, index) => ({
      step: index + 1,
      sessions: 100 - index,
      percent_of_start: 100 - index,
      percent_of_previous: index === 0 ? null : 99,
      dropped_sessions: index === 0 ? 0 : 1,
      bar_percent: 100 - index,
    })),
  });
  await openFunnel(
    page,
    `?compare=off&steps=${encodeURIComponent(JSON.stringify(steps))}`
  );

  await expect(
    page.getByRole('list', { name: 'Funnel steps' }).getByRole('listitem')
  ).toHaveCount(8);
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth'
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const items = await page
    .getByRole('list', { name: 'Funnel steps' })
    .getByRole('listitem')
    .all();
  const spills = await Promise.all(
    items.map(async item => {
      const column = await item.boundingBox();
      const boxes = await Promise.all(
        (await item.locator('*').all()).map(child => child.boundingBox())
      );
      return boxes
        .filter(box => box !== null && box.width > 1)
        .some(
          box =>
            column === null ||
            box === null ||
            box.x < column.x - 0.5 ||
            box.x + box.width > column.x + column.width + 0.5
        );
    })
  );
  expect(spills).toEqual(Array.from({ length: 8 }, () => false));
});
