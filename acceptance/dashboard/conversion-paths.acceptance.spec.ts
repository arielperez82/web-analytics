import { expect, type Page, test } from '@playwright/test';

import { type ApiRow, signIn, stubApi } from './support';

const pathRows: readonly ApiRow[] = [
  {
    steps: ['(entry)', '/home', '/pricing'],
    sessions: 40,
    share_percent: 50,
    conversions: 80,
    bar_percent: 100,
    previous_sessions: 30,
    previous_share_percent: 60,
    share_change: -10,
    sessions_change: 10,
    sessions_growth_percentage: 33.33,
    previous_conversions: 50,
    status: '',
  },
  {
    steps: ['/blog', '/docs', '/pricing'],
    sessions: 10,
    share_percent: 12.5,
    conversions: 80,
    bar_percent: 25,
    previous_sessions: 0,
    previous_share_percent: null,
    share_change: null,
    sessions_change: 10,
    sessions_growth_percentage: 100,
    previous_conversions: 50,
    status: 'new',
  },
];

const flow = (
  [fromStep, fromColumn]: readonly [string, number],
  [toStep, toColumn]: readonly [string, number],
  sessions: number,
  share: number,
  [fromSessions, fromShare]: readonly [number, number],
  [toSessions, toShare]: readonly [number, number]
): ApiRow => ({
  from_column: fromColumn,
  from_step: fromStep,
  to_column: toColumn,
  to_step: toStep,
  sessions,
  share_percent: share,
  from_sessions: fromSessions,
  from_share_percent: fromShare,
  to_sessions: toSessions,
  to_share_percent: toShare,
  conversions: 80,
});

const flowRows: readonly ApiRow[] = [
  flow(['(entry)', 3], ['/home', 2], 40, 50, [40, 50], [40, 50]),
  flow(['(earlier)', 3], ['/blog', 2], 10, 12.5, [10, 12.5], [10, 12.5]),
  flow(['/home', 2], ['/pricing', 1], 40, 50, [40, 50], [50, 62.5]),
  flow(['/blog', 2], ['/pricing', 1], 10, 12.5, [10, 12.5], [50, 62.5]),
  flow(['(entry)', 1], ['(goal)', 0], 30, 37.5, [30, 37.5], [80, 100]),
  flow(['/pricing', 1], ['(goal)', 0], 50, 62.5, [50, 62.5], [80, 100]),
];

const flowDiagram = (page: Page) =>
  page.getByRole('group', { name: /Flow of converting sessions to Signed up/ });

const pathItems = (page: Page) =>
  page.getByRole('list', { name: 'Conversion paths' }).locator(':scope > li');

const openPaths = async (page: Page, search = ''): Promise<void> => {
  await signIn(page);
  await page.goto(`/conversion-paths${search}`);
};

test('the sidebar leads to the paths to the first goal, each a chain of steps ending at the goal with the API figures', async ({
  page,
}) => {
  const api = await stubApi(page, { conversion_paths: pathRows });
  await signIn(page);

  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Conversion paths' })
    .click();

  await expect(page).toHaveURL(/\/conversion-paths/);
  await expect(
    page.getByRole('heading', { name: 'Conversion paths', level: 1 })
  ).toBeVisible();
  const items = pathItems(page);
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Entry/home/pricingSigned up');
  await expect(items.nth(0)).toContainText('40');
  await expect(items.nth(0)).toContainText('50%');
  await expect(items.nth(1)).toContainText('…/blog/docs/pricing');
  await expect(items.nth(1).locator('[data-bar]')).toHaveAttribute(
    'style',
    /width: 25%/
  );
  await expect(page.getByText('80 converting sessions')).toBeVisible();
  const query = api.requestsTo('conversion_paths').at(-1);
  expect(query?.get('goal_path')).toBe('/welcome/done');
  expect(query?.get('depth')).toBe('3');
  expect(query?.has('goal_denominator')).toBe(false);
});

test('a compared path shows its change in share and a new path says so, from the API', async ({
  page,
}) => {
  const api = await stubApi(page, { conversion_paths: pathRows });
  await openPaths(page);

  const items = pathItems(page);
  await expect(items.nth(0)).toContainText('-10 pp');
  await expect(items.nth(1)).toContainText('New');
  const query = api.requestsTo('conversion_paths').at(-1);
  expect(query?.get('include_previous_period')).toBe('true');
  expect(query?.get('compare')).toBe('previous_period');
});

test('the goal and the depth chosen are asked for and stay in the URL when the range changes', async ({
  page,
}) => {
  const api = await stubApi(page, { conversion_paths: pathRows });
  await openPaths(page);
  await expect(pathItems(page)).toHaveCount(2);

  await page.getByLabel('Goal', { exact: true }).selectOption('Real signups');
  await page
    .getByRole('group', { name: 'Pages before the goal' })
    .getByRole('button', { name: '5' })
    .click();
  await page
    .getByRole('group', { name: 'Quick ranges' })
    .getByRole('button', { name: 'Last 30 Days' })
    .click();

  await expect(page).toHaveURL(/days=30/);
  const url = new URL(page.url()).searchParams;
  expect(url.get('goal')).toBe('Real signups');
  expect(url.get('depth')).toBe('5');
  await expect
    .poll(() => api.requestsTo('conversion_paths').at(-1)?.get('depth'))
    .toBe('5');
  const query = api.requestsTo('conversion_paths').at(-1);
  expect(query?.has('goal_event_match')).toBe(true);
  expect(query?.has('goal_path')).toBe(false);
});

test('show more asks the API for the next paths', async ({ page }) => {
  const many: readonly ApiRow[] = Array.from({ length: 100 }, (_, index) => ({
    steps: ['(entry)', `/page-${String(index)}`],
    sessions: 100 - index,
    share_percent: 1,
    conversions: 5000,
    bar_percent: 100 - index,
  }));
  const api = await stubApi(page, {
    conversion_paths: query =>
      Number(query.get('limit')) > 100 ? [...many, ...many.slice(0, 5)] : many,
  });
  await openPaths(page, '?compare=off');
  await expect(pathItems(page)).toHaveCount(100);

  await page.getByRole('button', { name: 'Show more' }).click();

  await expect(pathItems(page)).toHaveCount(105);
  expect(api.requestsTo('conversion_paths').at(-1)?.get('limit')).toBe('200');
});

test('long paths do not scroll sideways on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const long = '/a-very-long-section-name/with-a-deep-path/and-more';
  await stubApi(page, {
    conversion_paths: [
      {
        steps: [
          `${long}/1`,
          `${long}/2`,
          `${long}/3`,
          `${long}/4`,
          `${long}/5`,
        ],
        sessions: 12345,
        share_percent: 99.99,
        conversions: 12346,
        bar_percent: 100,
      },
    ],
  });
  await openPaths(page, '?compare=off&depth=5');

  await expect(pathItems(page)).toHaveCount(1);
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth'
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the flows to the goal are drawn above the paths, each step and flow telling the API figures on hover and from the keyboard', async ({
  page,
}) => {
  const api = await stubApi(page, {
    conversion_paths: pathRows,
    conversion_flows: flowRows,
  });
  await openPaths(page, '?depth=3');

  const diagram = flowDiagram(page);
  await expect(diagram).toBeVisible();
  const diagramTop = (await diagram.boundingBox())?.y ?? Infinity;
  const listTop =
    (await page.getByRole('list', { name: 'Conversion paths' }).boundingBox())
      ?.y ?? 0;
  expect(diagramTop).toBeLessThan(listTop);
  expect(await diagram.locator('text').allTextContents()).toEqual(
    expect.arrayContaining(['Entry', 'Earlier pages', '/pricing', 'Signed up'])
  );

  await diagram
    .getByRole('img', { name: /^\/pricing, 1 step before Signed up/ })
    .hover();
  await expect(page.getByRole('tooltip')).toContainText('50 sessions');
  await expect(page.getByRole('tooltip')).toContainText(
    '62.5% of converting sessions'
  );

  await page.mouse.move(0, 0);
  await diagram.getByRole('img').first().focus();
  await expect(
    diagram.getByRole('img', { name: /^Earlier pages, 3 steps before/ })
  ).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(
    diagram.getByRole('img', { name: /^Entry, 3 steps before/ })
  ).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(
    diagram.getByRole('img', { name: /^From Entry to \/home: 40 sessions/ })
  ).toBeFocused();
  await expect(page.getByRole('tooltip')).toContainText('Entry → /home');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  const query = api.requestsTo('conversion_flows').at(-1);
  expect(query?.get('depth')).toBe('3');
  expect(query?.has('compare')).toBe(false);
});

for (const [scheme, accent] of [
  ['light', 'rgb(79, 70, 229)'],
  ['dark', 'rgb(138, 180, 255)'],
] as const) {
  test(`the flow diagram takes its colours from the ${scheme} theme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await stubApi(page, {
      conversion_paths: pathRows,
      conversion_flows: flowRows,
    });
    await openPaths(page);

    const step = flowDiagram(page)
      .getByRole('img', { name: /^\/home/ })
      .locator('rect');
    await expect(step).toHaveCSS('fill', accent);
  });
}

test('the flow diagram scrolls within its own box on a phone, never the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await stubApi(page, {
    conversion_paths: pathRows,
    conversion_flows: flowRows,
  });
  await openPaths(page, '?compare=off');

  await expect(flowDiagram(page)).toBeVisible();
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth'
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const scrolls = await page.evaluate<boolean>(
    "(() => { const box = document.querySelector('.flow-box'); return box !== null && box.scrollWidth > box.clientWidth; })()"
  );
  expect(scrolls).toBe(true);
});
